import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './discovery-download-panel.module.css';

import {
    discoveryQueries,
    getDiscoveryBridge,
    isTerminalTaskState,
} from '/@/renderer/features/discovery/api/discovery-api';
import { discoveryKeys } from '/@/renderer/features/discovery/api/query-keys';
import { useAlbumInLibrary } from '/@/renderer/features/discovery/hooks/use-album-in-library';
import { useWishlistStoreActions } from '/@/renderer/features/discovery/store/wishlist-store';
import { useDiscoverySettings } from '/@/renderer/store/settings.store';
import { logger } from '/@/renderer/utils/logger';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Divider } from '/@/shared/components/divider/divider';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import {
    DiscoveryAlbum,
    DiscoveryTrack,
    DownloadBackendConfig,
    DownloadCandidate,
    DownloadCandidateFile,
    DownloadQuery,
} from '/@/shared/types/discovery-types';

interface DiscoveryDownloadPanelProps {
    album: DiscoveryAlbum;
    tracks: DiscoveryTrack[];
}

const formatFileSize = (size: number) => `${(size / (1024 * 1024)).toFixed(1)} MB`;

/**
 * Queue freshness is judged against the moment the enqueue returned. The read is
 * wrapped so it happens in that callback rather than anywhere render reaches.
 */
const nowMs = () => Date.now();

const formatFormats = (files: DownloadCandidateFile[]) => {
    const extensions = files.map((file) => file.extension.replace(/^\./, '').toUpperCase());

    return Array.from(new Set(extensions))
        .filter((extension) => extension.length > 0)
        .join(', ');
};

export const DiscoveryDownloadPanel = ({ album, tracks }: DiscoveryDownloadPanelProps) => {
    const { t } = useTranslation();
    const { backendApiKey, backendUrl } = useDiscoverySettings();
    const queryClient = useQueryClient();

    const config: DownloadBackendConfig = useMemo(
        () => ({ apiKey: backendApiKey, baseUrl: backendUrl }),
        [backendApiKey, backendUrl],
    );
    const isConfigured = Boolean(config.baseUrl && config.apiKey);

    const [excludedTrackIds, setExcludedTrackIds] = useState<string[]>([]);
    const [selectedUsername, setSelectedUsername] = useState<null | string>(null);
    const [excludedFilenames, setExcludedFilenames] = useState<string[]>([]);

    const { add: addToWishlist } = useWishlistStoreActions();

    // What a successful enqueue started, kept only for this view: the album the
    // library is asked about, and the peer the queue is watched for.
    const [downloadTarget, setDownloadTarget] = useState<null | {
        artist: string;
        filenames: string[];
        peer: string;
        queuedAt: number;
        title: string;
    }>(null);

    const [hasRecheckedLibrary, setHasRecheckedLibrary] = useState(false);

    // Deselection is tracked instead of selection so every track starts selected
    // without a state reset when the tracklist arrives.
    const selectedTracks = tracks.filter((track) => !excludedTrackIds.includes(track.id));

    const searchMutation = useMutation({
        mutationFn: (query: DownloadQuery) => getDiscoveryBridge().backendSearch(config, query),
        onError: (error) => {
            logger.error('discovery backend search failed', { error: String(error) });
        },
        onSuccess: () => {
            setSelectedUsername(null);
            setExcludedFilenames([]);
        },
    });

    const rankedCandidates = [...(searchMutation.data?.candidates ?? [])].sort(
        (a, b) => b.score - a.score,
    );
    const selectedCandidate =
        rankedCandidates.find((candidate) => candidate.username === selectedUsername) ?? null;

    const chosenFilenames = (selectedCandidate?.files ?? [])
        .filter((file) => !file.isLocked && !excludedFilenames.includes(file.filename))
        .map((file) => file.filename);

    const enqueueMutation = useMutation({
        mutationFn: (candidate: DownloadCandidate) =>
            getDiscoveryBridge().backendEnqueue(config, candidate, chosenFilenames),
        onError: (error) => {
            logger.error('discovery backend enqueue failed', { error: String(error) });
        },
        onSuccess: (result, candidate) => {
            void queryClient.invalidateQueries({ queryKey: discoveryKeys.downloadQueue(config) });

            // Only a queued file can land, so a download where nothing started
            // leaves the panel with no arrival to wait for.
            if (result.enqueued > 0) {
                setDownloadTarget({
                    artist: album.artist,
                    // Peer identity is not transfer identity: the same peer keeps
                    // handing out other files, so settling is tracked per file.
                    filenames: [...chosenFilenames],
                    peer: candidate.username,
                    queuedAt: nowMs(),
                    title: album.title,
                });
                // Each enqueue gets its own second check, so a later download from
                // this panel is not left with the previous one's answer.
                setHasRecheckedLibrary(false);
            }

            if (result.failed.length > 0) {
                toast.warn({
                    message:
                        result.enqueued > 0
                            ? t('page.discovery.enqueuePartial', {
                                  count: result.failed.length,
                                  enqueued: result.enqueued,
                              })
                            : t('page.discovery.enqueueFailed', { count: result.failed.length }),
                });
                return;
            }

            toast.success({
                message: t('page.discovery.enqueueSuccess', { count: result.enqueued }),
            });
        },
    });

    const { isInLibrary, refetch: refetchLibraryAlbum } = useAlbumInLibrary({
        artist: downloadTarget?.artist ?? '',
        enabled: downloadTarget !== null,
        title: downloadTarget?.title ?? '',
    });

    // Whether this peer still has transfers running is the queue's answer, so the
    // query the Downloads page polls is reused here instead of a second poller.
    const queueQuery = useQuery(discoveryQueries.downloadQueue(config));

    const peerTasks = downloadTarget
        ? (queueQuery.data ?? []).filter(
              (task) =>
                  task.username === downloadTarget.peer &&
                  downloadTarget.filenames.includes(task.filename),
          )
        : [];

    // A queue response fetched before this enqueue cannot speak for these files,
    // and seeing none of them is not the same as seeing them finish.
    const isPeerSettled =
        downloadTarget !== null &&
        queueQuery.dataUpdatedAt > downloadTarget.queuedAt &&
        peerTasks.length > 0 &&
        peerTasks.every((task) => isTerminalTaskState(task.state));

    // One extra lookup, once. The files arrive after the first check and the
    // server only lists the release once it has scanned them, so a check after
    // the queue drains is the second and last chance to see it.
    useEffect(() => {
        if (!isPeerSettled || hasRecheckedLibrary) {
            return;
        }

        setHasRecheckedLibrary(true);
        void refetchLibraryAlbum();
    }, [hasRecheckedLibrary, isPeerSettled, refetchLibraryAlbum]);

    const handleToggleTrack = (trackId: string, isChecked: boolean) => {
        setExcludedTrackIds((current) =>
            isChecked ? current.filter((id) => id !== trackId) : [...current, trackId],
        );
    };

    const handleToggleFile = (filename: string, isChecked: boolean) => {
        setExcludedFilenames((current) =>
            isChecked ? current.filter((name) => name !== filename) : [...current, filename],
        );
    };

    const handleSelectCandidate = (candidate: DownloadCandidate) => {
        setSelectedUsername(candidate.username);
        setExcludedFilenames([]);
    };

    const handleFindSources = () => {
        searchMutation.mutate({
            album: album.title,
            artist: album.artist,
            trackTitles: selectedTracks.map((track) => track.title),
        });
    };

    const handleAddToWanted = () => {
        addToWishlist(
            album,
            selectedTracks.map((track) => track.title),
        );
        toast.success({ message: t('page.discovery.addedToWanted', { title: album.title }) });
    };

    const handleDownload = () => {
        if (!selectedCandidate || chosenFilenames.length === 0) {
            return;
        }

        enqueueMutation.mutate(selectedCandidate);
    };

    const enqueueResult = enqueueMutation.data;

    const renderEnqueueSummary = () => {
        if (!enqueueResult) {
            return null;
        }

        if (enqueueResult.failed.length === 0) {
            return t('page.discovery.enqueueSuccess', { count: enqueueResult.enqueued });
        }

        if (enqueueResult.enqueued === 0) {
            return t('page.discovery.enqueueFailed', { count: enqueueResult.failed.length });
        }

        return t('page.discovery.enqueuePartial', {
            count: enqueueResult.failed.length,
            enqueued: enqueueResult.enqueued,
        });
    };

    return (
        <Stack gap="md">
            <Stack gap="xs">
                <Text fw={600}>{t('page.discovery.tracksToDownload')}</Text>
                {!isConfigured && (
                    <Text isMuted size="sm">
                        {t('page.discovery.backendNotConfigured')}
                    </Text>
                )}
                {tracks.length === 0 && (
                    <Text isMuted size="sm">
                        {t('page.discovery.tracklistEmpty')}
                    </Text>
                )}
                {tracks.map((track) => (
                    <Checkbox
                        checked={!excludedTrackIds.includes(track.id)}
                        disabled={!isConfigured}
                        key={track.id}
                        label={`${track.discNumber}-${track.position}. ${track.title}`}
                        onChange={(event) =>
                            handleToggleTrack(track.id, event.currentTarget.checked)
                        }
                        size="xs"
                    />
                ))}
            </Stack>

            <Group>
                <Button
                    disabled={!isConfigured || selectedTracks.length === 0}
                    loading={searchMutation.isPending}
                    onClick={handleFindSources}
                    size="compact-sm"
                >
                    {t('page.discovery.findSources')}
                </Button>
                {/* Offered next to the search rather than only after it: the
                    selection is all it needs, so it works before a search and in
                    either no-sources state without being rendered twice. */}
                <Button
                    disabled={selectedTracks.length === 0}
                    onClick={handleAddToWanted}
                    size="compact-sm"
                    variant="default"
                >
                    {t('page.discovery.addToWanted')}
                </Button>
                {searchMutation.isError && (
                    <Text size="sm">{t('page.discovery.findSourcesFailed')}</Text>
                )}
            </Group>

            {searchMutation.isSuccess && rankedCandidates.length === 0 && searchMutation.data && (
                <Text isMuted size="sm">
                    {searchMutation.data.responseCount === 0
                        ? t('page.discovery.noPeersFound')
                        : t('page.discovery.peersNoMatch', {
                              count: searchMutation.data.responseCount,
                          })}
                </Text>
            )}

            {rankedCandidates.length > 0 && (
                <Stack gap="xs">
                    {rankedCandidates.map((candidate) => {
                        const missingTrackCount = Math.max(
                            0,
                            selectedTracks.length - candidate.matchedTrackCount,
                        );

                        return (
                            <button
                                className={clsx(styles.candidate, {
                                    [styles.selected]: candidate.username === selectedUsername,
                                })}
                                key={`${candidate.searchId}-${candidate.username}`}
                                onClick={() => handleSelectCandidate(candidate)}
                                type="button"
                            >
                                <Group justify="space-between" wrap="nowrap">
                                    <Text fw={600} overflow="hidden" size="sm">
                                        {candidate.username}
                                    </Text>
                                    <Badge size="xs">
                                        {t('page.discovery.candidateScore', {
                                            score: candidate.score,
                                        })}
                                    </Badge>
                                </Group>
                                <Group gap="xs">
                                    <Text isMuted size="xs">
                                        {t('page.discovery.matchedTracks', {
                                            count: candidate.matchedTrackCount,
                                            total: selectedTracks.length,
                                        })}
                                    </Text>
                                    {missingTrackCount > 0 && (
                                        <Text isMuted size="xs">
                                            {t('page.discovery.missingTracks', {
                                                count: missingTrackCount,
                                            })}
                                        </Text>
                                    )}
                                    <Text isMuted size="xs">
                                        {formatFormats(candidate.files)}
                                    </Text>
                                </Group>
                                <Group gap="xs">
                                    {candidate.freeUploadSlot && (
                                        <Badge size="xs">{t('page.discovery.freeSlot')}</Badge>
                                    )}
                                    <Text isMuted size="xs">
                                        {t('page.discovery.queueLength', {
                                            count: candidate.queueLength,
                                        })}
                                    </Text>
                                </Group>
                            </button>
                        );
                    })}
                </Stack>
            )}

            {selectedCandidate && (
                <>
                    <Divider />
                    <Stack gap="xs">
                        <Text fw={600} size="sm">
                            {t('page.discovery.filesFrom', {
                                username: selectedCandidate.username,
                            })}
                        </Text>
                        {selectedCandidate.files.map((file) => (
                            <Checkbox
                                checked={
                                    !file.isLocked && !excludedFilenames.includes(file.filename)
                                }
                                disabled={!isConfigured || file.isLocked}
                                key={file.filename}
                                label={`${file.filename} (${formatFileSize(file.size)})`}
                                onChange={(event) =>
                                    handleToggleFile(file.filename, event.currentTarget.checked)
                                }
                                size="xs"
                            />
                        ))}
                        <Button
                            disabled={!isConfigured || chosenFilenames.length === 0}
                            loading={enqueueMutation.isPending}
                            onClick={handleDownload}
                            size="compact-sm"
                        >
                            {t('page.discovery.downloadSelected', {
                                count: chosenFilenames.length,
                            })}
                        </Button>
                        {enqueueResult && (
                            <Stack gap="xs">
                                <Text size="sm">{renderEnqueueSummary()}</Text>
                                {enqueueResult.failed.map((filename) => (
                                    <Text isMuted key={filename} size="xs">
                                        {filename}
                                    </Text>
                                ))}
                                {/* The library check replaces the progress hint
                                    once the server reports the release. */}
                                {downloadTarget &&
                                    (isInLibrary ? (
                                        <Badge size="xs">{t('page.discovery.inLibrary')}</Badge>
                                    ) : (
                                        <Text isMuted size="xs">
                                            {t('page.discovery.enqueueProgress')}
                                        </Text>
                                    ))}
                            </Stack>
                        )}
                    </Stack>
                </>
            )}
        </Stack>
    );
};
