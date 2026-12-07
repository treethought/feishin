import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';

interface DiscoveryPreviewButtonProps {
    isPlaying: boolean;
    isUnavailable: boolean;
    onPlay: () => Promise<void>;
    onStop: () => void;
}

/**
 * Plays a third-party clip rather than a library track, so it talks to the
 * preview hook instead of the player store, the queue, or scrobbling. It owns
 * only the resolving indicator; what plays, and for how long, is the hook's.
 */
export const DiscoveryPreviewButton = ({
    isPlaying,
    isUnavailable,
    onPlay,
    onStop,
}: DiscoveryPreviewButtonProps) => {
    const { t } = useTranslation();
    const [isResolving, setIsResolving] = useState(false);

    const label = isPlaying ? t('page.discovery.previewStop') : t('page.discovery.previewPlay');

    const handleClick = async () => {
        if (isPlaying) {
            onStop();
            return;
        }

        setIsResolving(true);

        try {
            await onPlay();
        } finally {
            setIsResolving(false);
        }
    };

    if (isResolving) {
        return (
            <ActionIcon
                aria-label={t('page.discovery.previewResolving')}
                disabled
                size="compact-sm"
                stopsPropagation
                variant="subtle"
            >
                <Spinner size="sm" />
            </ActionIcon>
        );
    }

    if (isUnavailable) {
        return (
            // A disabled button does not emit pointer events, so the tooltip has
            // to target a wrapper element.
            <Tooltip label={t('page.discovery.previewUnavailable')}>
                <span>
                    <ActionIcon
                        aria-label={t('page.discovery.previewUnavailable')}
                        disabled
                        icon="mediaPlay"
                        size="compact-sm"
                        stopsPropagation
                        variant="subtle"
                    />
                </span>
            </Tooltip>
        );
    }

    return (
        <ActionIcon
            aria-label={label}
            icon={isPlaying ? 'mediaStop' : 'mediaPlay'}
            onClick={() => {
                void handleClick();
            }}
            size="compact-sm"
            // A preview is never meant to open whatever the control sits on.
            stopsPropagation
            tooltip={{ label }}
            variant="subtle"
        />
    );
};
