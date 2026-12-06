import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './discovery-download-panel.module.css';

import { getDiscoveryBridge } from '/@/renderer/features/discovery/api/discovery-api';
import { discoveryKeys } from '/@/renderer/features/discovery/api/query-keys';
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

    const rankedCandidates = [...(searchMutation.data ?? [])].sort((a, b) => b.score - a.score);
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
        onSuccess: (result) => {
            void queryClient.invalidateQueries({ queryKey: discoveryKeys.downloadQueue(config) });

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
                {searchMutation.isError && (
                    <Text size="sm">{t('page.discovery.findSourcesFailed')}</Text>
                )}
            </Group>

            {searchMutation.isSuccess && rankedCandidates.length === 0 && (
                <Text isMuted size="sm">
                    {t('page.discovery.noSourcesFound')}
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
                            </Stack>
                        )}
                    </Stack>
                </>
            )}
        </Stack>
    );
};
