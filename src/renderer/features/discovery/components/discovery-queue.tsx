import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import styles from './discovery-queue.module.css';

import {
    discoveryQueries,
    getDiscoveryBridge,
    isTerminalTaskState,
} from '/@/renderer/features/discovery/api/discovery-api';
import { discoveryKeys } from '/@/renderer/features/discovery/api/query-keys';
import { logger } from '/@/renderer/utils/logger';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Progress } from '/@/shared/components/progress/progress';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { DownloadBackendConfig, DownloadTask } from '/@/shared/types/discovery-types';

const QUEUE_PLACEHOLDER_COUNT = 3;

const STATE_LABELS: Record<DownloadTask['state'], string> = {
    cancelled: 'page.discovery.state.cancelled',
    completed: 'page.discovery.state.completed',
    downloading: 'page.discovery.state.downloading',
    errored: 'page.discovery.state.errored',
    queued: 'page.discovery.state.queued',
};

interface DiscoveryQueueProps {
    config: DownloadBackendConfig;
}

export const DiscoveryQueue = ({ config }: DiscoveryQueueProps) => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const queueQuery = useQuery(discoveryQueries.downloadQueue(config));

    const cancelMutation = useMutation({
        mutationFn: (task: DownloadTask) =>
            getDiscoveryBridge().backendCancel(config, {
                taskId: task.taskId,
                username: task.username,
            }),
        onError: (error) => {
            logger.error('discovery backend cancel failed', { error: String(error) });
        },
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: discoveryKeys.downloadQueue(config) });
        },
    });

    // The queue query is disabled without a configured backend, so there is
    // nothing to show and nothing to poll.
    if (!config.baseUrl || !config.apiKey) {
        return null;
    }

    const renderQueue = () => {
        if (queueQuery.isPending) {
            return (
                <Stack gap="xs">
                    {Array.from({ length: QUEUE_PLACEHOLDER_COUNT }, (_, index) => (
                        <Skeleton height="2rem" key={`queue-skeleton-${index}`} />
                    ))}
                </Stack>
            );
        }

        if (queueQuery.isError) {
            return <Text size="sm">{t('page.discovery.queueFailed')}</Text>;
        }

        if (queueQuery.data.length === 0) {
            return (
                <Text isMuted size="sm">
                    {t('page.discovery.queueEmpty')}
                </Text>
            );
        }

        return (
            <Stack gap="sm">
                {queueQuery.data.map((task) => (
                    <Group gap="sm" key={task.taskId} wrap="nowrap">
                        <Stack className={styles['task-main']} gap="xs">
                            <Text overflow="hidden" size="sm">
                                {task.filename}
                            </Text>
                            <Text isMuted size="xs">
                                {task.username}
                            </Text>
                            <Group gap="sm" wrap="nowrap">
                                <Progress className={styles.progress} value={task.percent} />
                                <Text isMuted size="xs">
                                    {t('page.discovery.percent', {
                                        percent: Math.round(task.percent),
                                    })}
                                </Text>
                            </Group>
                            {task.error && <Text size="xs">{task.error}</Text>}
                        </Stack>
                        <Badge size="xs">{t(STATE_LABELS[task.state])}</Badge>
                        {!isTerminalTaskState(task.state) && (
                            <Button
                                loading={
                                    cancelMutation.isPending &&
                                    cancelMutation.variables?.taskId === task.taskId
                                }
                                onClick={() => cancelMutation.mutate(task)}
                                size="compact-xs"
                                variant="subtle"
                            >
                                {t('page.discovery.cancel')}
                            </Button>
                        )}
                    </Group>
                ))}
            </Stack>
        );
    };

    return (
        <Stack gap="xs">
            <Text fw={600}>{t('page.discovery.downloads')}</Text>
            {renderQueue()}
        </Stack>
    );
};
