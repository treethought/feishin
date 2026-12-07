import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import styles from './discovery-wanted-list.module.css';

import { getDiscoveryBridge } from '/@/renderer/features/discovery/api/discovery-api';
import {
    useWishlistEntries,
    useWishlistStoreActions,
    WishlistEntry,
} from '/@/renderer/features/discovery/store/wishlist-store';
import { formatDateAbsolute, formatDateRelative } from '/@/renderer/utils/format';
import { logger } from '/@/renderer/utils/logger';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Image } from '/@/shared/components/image/image';
import { Paper } from '/@/shared/components/paper/paper';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { DownloadBackendConfig } from '/@/shared/types/discovery-types';

interface DiscoveryWantedListProps {
    config: DownloadBackendConfig;
}

/**
 * Albums the user wanted but could not download. Retrying only re-runs the
 * source search: a peer still has to be picked and enqueued in the album panel,
 * so this list can never start a transfer on its own.
 */
export const DiscoveryWantedList = ({ config }: DiscoveryWantedListProps) => {
    const { t } = useTranslation();
    const entries = useWishlistEntries();
    const { recordAttempt, remove } = useWishlistStoreActions();

    const isBackendConfigured = Boolean(config.baseUrl && config.apiKey);

    const retryMutation = useMutation({
        mutationFn: (entry: WishlistEntry) =>
            getDiscoveryBridge().backendSearch(config, {
                album: entry.album.title,
                artist: entry.album.artist,
                trackTitles: entry.trackTitles,
            }),
        onError: (error, entry) => {
            logger.error('discovery wanted retry failed', { error: String(error) });
            // A failed retry still counts: the row reports when the user last
            // tried, whether or not the backend answered.
            recordAttempt(entry.id);
            toast.warn({ message: t('page.discovery.findSourcesFailed') });
        },
        onSuccess: (result, entry) => {
            recordAttempt(entry.id);

            if (result.candidates.length === 0) {
                toast.info({
                    message:
                        result.responseCount === 0
                            ? t('page.discovery.wantedNoPeers')
                            : t('page.discovery.wantedPeersNoMatch', {
                                  count: result.responseCount,
                              }),
                });
                return;
            }

            toast.success({
                message: t('page.discovery.wantedRetryFound', { count: result.candidates.length }),
            });
        },
    });

    const renderEntry = (entry: WishlistEntry) => {
        const isRetrying = retryMutation.isPending && retryMutation.variables?.id === entry.id;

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
                                    : t('page.discovery.wantedNeverRetried')}
                            </Text>
                        </Group>
                        <Text isMuted size="xs">
                            {t('page.discovery.wantedTracks', { count: entry.trackTitles.length })}
                        </Text>
                    </Stack>
                    <Stack align="flex-end" gap="xs">
                        <Button
                            disabled={!isBackendConfigured || retryMutation.isPending}
                            loading={isRetrying}
                            onClick={() => retryMutation.mutate(entry)}
                            size="compact-xs"
                            variant="default"
                        >
                            {t('page.discovery.wantedRetry')}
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
                {!isBackendConfigured && (
                    <Text isMuted size="xs">
                        {t('page.downloads.backendNotConfigured')}
                    </Text>
                )}
            </Group>
            <Text isMuted size="sm">
                {t('page.discovery.wantedDescription')}
            </Text>
            <Stack gap="sm">{entries.map(renderEntry)}</Stack>
        </Stack>
    );
};
