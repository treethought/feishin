import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './discovery-wanted-list.module.css';

import { DiscoveryDownloadPanel } from '/@/renderer/features/discovery/components/discovery-download-panel';
import {
    useWishlistEntries,
    useWishlistStoreActions,
    WishlistEntry,
} from '/@/renderer/features/discovery/store/wishlist-store';
import { formatDateAbsolute, formatDateRelative } from '/@/renderer/utils/format';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Divider } from '/@/shared/components/divider/divider';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Image } from '/@/shared/components/image/image';
import { Paper } from '/@/shared/components/paper/paper';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { DiscoveryTrack } from '/@/shared/types/discovery-types';

interface WantedEntryDownloadProps {
    entry: WishlistEntry;
}

/**
 * A wanted entry knows the track titles it was added with, not a resolved
 * tracklist, so the panel is handed one synthesized track per wanted title. The
 * ids are derived from the entry and the index, which keeps the panel's
 * selection keyed to the same tracks for as long as it stays open.
 */
const WantedEntryDownload = ({ entry }: WantedEntryDownloadProps) => {
    const { recordAttempt } = useWishlistStoreActions();

    const tracks = useMemo<DiscoveryTrack[]>(
        () =>
            entry.trackTitles.map((title, index) => ({
                artist: entry.album.artist,
                discNumber: 1,
                durationMs: null,
                id: `${entry.id}#${index}`,
                position: index + 1,
                title,
            })),
        [entry.album.artist, entry.id, entry.trackTitles],
    );

    // Opening the panel is what this row counts as an attempt. The dependencies
    // are values, so the store update the call causes cannot count a second one.
    useEffect(() => {
        recordAttempt(entry.id);
    }, [entry.id, recordAttempt]);

    return <DiscoveryDownloadPanel album={entry.album} tracks={tracks} />;
};

/**
 * Albums the user wanted but could not download. Opening one mounts the album
 * panel in place, so the search, peer choice, and queue belong to this page
 * instead of sending the user back to discovery.
 */
export const DiscoveryWantedList = () => {
    const { t } = useTranslation();
    const entries = useWishlistEntries();
    const { remove } = useWishlistStoreActions();

    // One entry at a time: two open panels would each poll the download queue for
    // their own files and neither would own the answer.
    const [expandedId, setExpandedId] = useState<null | string>(null);

    const handleToggle = (id: string) => {
        setExpandedId((current) => (current === id ? null : id));
    };

    const renderEntry = (entry: WishlistEntry) => {
        const isExpanded = expandedId === entry.id;

        return (
            <Paper className={styles.entry} key={entry.id} p="sm" withBorder>
                <Group align="flex-start" gap="md" wrap="nowrap">
                    <div className={styles.cover}>
                        <Image src={entry.album.coverUrl ?? undefined} />
                    </div>
                    <Stack className={styles.main} gap="xs">
                        <Text fw={600} overflow="hidden" size="sm">
                            {entry.album.title}
                        </Text>
                        <Text isMuted overflow="hidden" size="xs">
                            {entry.album.artist}
                        </Text>
                        <Group gap="sm">
                            {entry.album.year && (
                                <Text isMuted size="xs">
                                    {entry.album.year}
                                </Text>
                            )}
                            <Text isMuted size="xs">
                                {t('page.discovery.wantedAddedOn', {
                                    date: formatDateAbsolute(entry.addedAt),
                                })}
                            </Text>
                            <Text isMuted size="xs">
                                {t('page.discovery.wantedAttempts', { count: entry.attempts })}
                            </Text>
                            <Text isMuted size="xs">
                                {entry.lastAttemptAt
                                    ? t('page.discovery.wantedLastAttempt', {
                                          time: formatDateRelative(entry.lastAttemptAt),
                                      })
                                    : t('page.discovery.wantedNeverTried')}
                            </Text>
                        </Group>
                        <Text isMuted size="xs">
                            {t('page.discovery.wantedTracks', { count: entry.trackTitles.length })}
                        </Text>
                    </Stack>
                    <Stack align="flex-end" gap="xs">
                        <Button
                            aria-expanded={isExpanded}
                            leftSection={
                                <Icon icon={isExpanded ? 'arrowUpS' : 'arrowDownS'} size="xs" />
                            }
                            onClick={() => handleToggle(entry.id)}
                            size="compact-xs"
                            variant="default"
                        >
                            {isExpanded
                                ? t('page.discovery.close')
                                : t('page.discovery.wantedDownload')}
                        </Button>
                        <ActionIcon
                            aria-label={t('page.discovery.wantedRemove')}
                            icon="delete"
                            onClick={() => remove(entry.id)}
                            size="compact-xs"
                            tooltip={{ label: t('page.discovery.wantedRemove') }}
                            variant="subtle"
                        />
                    </Stack>
                </Group>
                {isExpanded && (
                    <>
                        <Divider />
                        <WantedEntryDownload entry={entry} />
                    </>
                )}
            </Paper>
        );
    };

    if (entries.length === 0) {
        return (
            <Stack gap="md">
                <Text isMuted size="sm">
                    {t('page.discovery.wantedDescription')}
                </Text>
                <Paper className={styles.empty} p="lg" withBorder>
                    <Stack align="center" gap="xs">
                        <Icon color="muted" icon="star" size="lg" />
                        <Text isMuted size="sm">
                            {t('page.discovery.wantedEmpty')}
                        </Text>
                    </Stack>
                </Paper>
            </Stack>
        );
    }

    return (
        <Stack gap="md">
            <Group className={styles.header} gap="sm" justify="space-between" wrap="nowrap">
                <Group gap="sm" wrap="nowrap">
                    <Text fw={600}>{t('page.discovery.wanted')}</Text>
                    <Text isMuted size="xs">
                        {t('page.discovery.wantedTotal', { total: entries.length })}
                    </Text>
                </Group>
            </Group>
            <Text isMuted size="sm">
                {t('page.discovery.wantedDescription')}
            </Text>
            <Stack gap="sm">{entries.map(renderEntry)}</Stack>
        </Stack>
    );
};
