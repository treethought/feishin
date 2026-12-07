import { openConfirmModal } from '@mantine/modals';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './discovery-queue.module.css';

import {
    discoveryQueries,
    getDiscoveryBridge,
    isTerminalTaskState,
} from '/@/renderer/features/discovery/api/discovery-api';
import { discoveryKeys } from '/@/renderer/features/discovery/api/query-keys';
import { formatSizeString } from '/@/renderer/utils/format';
import { logger } from '/@/renderer/utils/logger';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Paper } from '/@/shared/components/paper/paper';
import { Progress } from '/@/shared/components/progress/progress';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { DownloadBackendConfig, DownloadTask } from '/@/shared/types/discovery-types';

const QUEUE_PLACEHOLDER_COUNT = 3;

/** Past this many completions in one poll, a single toast names the count. */
const MAX_NAMED_COMPLETIONS = 3;

const TOAST_FILENAME_LIMIT = 60;

const STATE_LABELS: Record<DownloadTask['state'], string> = {
    cancelled: 'page.discovery.state.cancelled',
    completed: 'page.discovery.state.completed',
    downloading: 'page.discovery.state.downloading',
    errored: 'page.discovery.state.errored',
    queued: 'page.discovery.state.queued',
};

const STATE_CLASSES: Record<DownloadTask['state'], string> = {
    cancelled: styles['state-cancelled'],
    completed: styles['state-completed'],
    downloading: styles['state-downloading'],
    errored: styles['state-errored'],
    queued: styles['state-queued'],
};

/** Both mutations only need these two fields to address a transfer on the backend. */
const taskRef = (task: DownloadTask): Pick<DownloadTask, 'taskId' | 'username'> => ({
    taskId: task.taskId,
    username: task.username,
});

const truncateFilename = (filename: string) =>
    filename.length > TOAST_FILENAME_LIMIT
        ? `${filename.slice(0, TOAST_FILENAME_LIMIT - 1)}…`
        : filename;

/**
 * Announces transfers that finish while this page is open. The queue only polls
 * while something is in flight, so a transition is observable here only during
 * that window, which is the scope this announcement is meant to cover.
 */
const useCompletedTransferToasts = (tasks: DownloadTask[] | undefined) => {
    const { t } = useTranslation();
    const lastStates = useRef(new Map<string, DownloadTask['state']>());
    const announced = useRef(new Set<string>());

    useEffect(() => {
        const current = tasks ?? [];

        const finished = current.filter((task) => {
            const previous = lastStates.current.get(task.taskId);
            // The first sighting of a task is recorded silently, so opening the
            // page does not announce transfers that already finished.
            if (previous === undefined || previous === 'completed') {
                return false;
            }

            return task.state === 'completed' && !announced.current.has(task.taskId);
        });

        // Rebuilding from this response drops the entries of tasks that left the
        // queue, so the refs stay no larger than the queue itself.
        const present = new Set(current.map((task) => task.taskId));
        lastStates.current = new Map(current.map((task) => [task.taskId, task.state]));
        for (const taskId of announced.current) {
            if (!present.has(taskId)) {
                announced.current.delete(taskId);
            }
        }

        if (finished.length === 0) {
            return;
        }

        for (const task of finished) {
            announced.current.add(task.taskId);
        }

        if (finished.length > MAX_NAMED_COMPLETIONS) {
            toast.success({
                message: t('page.discovery.completeMany', { count: finished.length }),
            });
            return;
        }

        for (const task of finished) {
            toast.success({
                message: t('page.discovery.complete', {
                    filename: truncateFilename(task.filename),
                }),
            });
        }
    }, [t, tasks]);
};

interface DiscoveryQueueProps {
    config: DownloadBackendConfig;
}

export const DiscoveryQueue = ({ config }: DiscoveryQueueProps) => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const queueQuery = useQuery(discoveryQueries.downloadQueue(config));

    useCompletedTransferToasts(queueQuery.data);

    const invalidateQueue = () =>
        queryClient.invalidateQueries({ queryKey: discoveryKeys.downloadQueue(config) });

    const reportFailure = (message: string, error: unknown) => {
        logger.error(message, { error: String(error) });
        toast.error({ message });
    };

    const cancelMutation = useMutation({
        mutationFn: (task: DownloadTask) =>
            getDiscoveryBridge().backendCancel(config, taskRef(task)),
        onError: (error) => reportFailure(t('page.discovery.cancelFailed'), error),
        onSuccess: invalidateQueue,
    });

    const clearCompletedMutation = useMutation({
        mutationFn: () => getDiscoveryBridge().backendClearCompleted(config),
        onError: (error) => reportFailure(t('page.discovery.clearCompletedFailed'), error),
        onSuccess: invalidateQueue,
    });

    const removeMutation = useMutation({
        mutationFn: (task: DownloadTask) =>
            getDiscoveryBridge().backendRemove(config, taskRef(task)),
        onError: (error) => reportFailure(t('page.discovery.removeFailed'), error),
        onSuccess: invalidateQueue,
    });

    // The queue query is disabled without a configured backend, so there is
    // nothing to show and nothing to poll.
    if (!config.baseUrl || !config.apiKey) {
        return null;
    }

    const tasks = queueQuery.data ?? [];
    const hasTerminalTask = tasks.some((task) => isTerminalTaskState(task.state));
    const isBusy =
        cancelMutation.isPending || clearCompletedMutation.isPending || removeMutation.isPending;

    const confirmClearCompleted = () => {
        // Clearing drops queue records on slskd; it cannot touch files that the
        // backend already finished writing, so the confirmation says so.
        openConfirmModal({
            centered: true,
            children: <Text size="sm">{t('page.discovery.clearCompletedConfirm')}</Text>,
            confirmProps: { color: 'red' },
            labels: {
                cancel: t('common.cancel'),
                confirm: t('page.discovery.clearCompleted'),
            },
            onConfirm: () => clearCompletedMutation.mutate(),
            title: t('page.discovery.clearCompletedTitle'),
        });
    };

    const renderTask = (task: DownloadTask) => {
        const isTerminal = isTerminalTaskState(task.state);
        const isCancelling =
            cancelMutation.isPending && cancelMutation.variables?.taskId === task.taskId;
        const isRemoving =
            removeMutation.isPending && removeMutation.variables?.taskId === task.taskId;

        return (
            <Paper className={styles['task-card']} key={task.taskId} p="sm" withBorder>
                <Group align="flex-start" gap="md" wrap="nowrap">
                    <Stack className={styles['task-main']} gap="xs">
                        <Text overflow="hidden" size="sm">
                            {task.filename}
                        </Text>
                        <Text isMuted overflow="hidden" size="xs">
                            {t('page.discovery.queueMeta', {
                                size: formatSizeString(task.size),
                                username: task.username,
                            })}
                        </Text>
                        <Group gap="sm" wrap="nowrap">
                            <Progress className={styles.progress} size="sm" value={task.percent} />
                            <Text className={styles['task-percent']} isMuted size="xs">
                                {t('page.discovery.percent', {
                                    percent: Math.round(task.percent),
                                })}
                            </Text>
                        </Group>
                        {task.error && <Text size="xs">{task.error}</Text>}
                    </Stack>
                    <Stack align="flex-end" gap="xs">
                        <Badge
                            className={clsx(styles['task-state'], STATE_CLASSES[task.state])}
                            size="xs"
                        >
                            {t(STATE_LABELS[task.state])}
                        </Badge>
                        {isTerminal ? (
                            <ActionIcon
                                aria-label={t('page.discovery.remove')}
                                disabled={isBusy}
                                icon="delete"
                                loading={isRemoving}
                                onClick={() => removeMutation.mutate(task)}
                                size="compact-xs"
                                tooltip={{ label: t('page.discovery.removeTooltip') }}
                                variant="subtle"
                            />
                        ) : (
                            <Button
                                disabled={isBusy}
                                loading={isCancelling}
                                onClick={() => cancelMutation.mutate(task)}
                                size="compact-xs"
                                variant="subtle"
                            >
                                {t('page.discovery.cancel')}
                            </Button>
                        )}
                    </Stack>
                </Group>
            </Paper>
        );
    };

    const renderQueue = () => {
        if (queueQuery.isPending) {
            return (
                <Stack gap="xs">
                    {Array.from({ length: QUEUE_PLACEHOLDER_COUNT }, (_, index) => (
                        <Skeleton height="4rem" key={`queue-skeleton-${index}`} />
                    ))}
                </Stack>
            );
        }

        if (queueQuery.isError) {
            return <Text size="sm">{t('page.discovery.queueFailed')}</Text>;
        }

        if (tasks.length === 0) {
            return (
                <Paper className={styles.empty} p="lg" withBorder>
                    <Stack align="center" gap="xs">
                        <Icon color="muted" icon="download" size="lg" />
                        <Text isMuted size="sm">
                            {t('page.discovery.queueEmpty')}
                        </Text>
                    </Stack>
                </Paper>
            );
        }

        return <Stack gap="sm">{tasks.map(renderTask)}</Stack>;
    };

    return (
        <Stack gap="md">
            <Group className={styles.header} gap="sm" justify="space-between" wrap="nowrap">
                <Group gap="sm" wrap="nowrap">
                    <Text fw={600}>{t('page.discovery.downloads')}</Text>
                    <Text isMuted size="xs">
                        {t('page.discovery.queueTotal', { total: tasks.length })}
                    </Text>
                </Group>
                {hasTerminalTask && (
                    <Button
                        disabled={isBusy}
                        loading={clearCompletedMutation.isPending}
                        onClick={confirmClearCompleted}
                        size="compact-sm"
                        variant="default"
                    >
                        {t('page.discovery.clearCompleted')}
                    </Button>
                )}
            </Group>
            {renderQueue()}
        </Stack>
    );
};
