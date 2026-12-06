import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { DiscoveryAlbum, DiscoveryTrack, PreviewRequest } from '/@/shared/types/discovery-types';

interface DiscoveryPreviewButtonProps {
    album: DiscoveryAlbum;
    isPlaying: boolean;
    isUnavailable: boolean;
    onPlay: (request: PreviewRequest, trackId: string) => Promise<void>;
    onStop: () => void;
    track: DiscoveryTrack;
}

/**
 * Plays a third-party clip rather than a library track, so it talks to the
 * preview resolver and the detail view's private audio element instead of the
 * player store, the queue, or scrobbling.
 */
export const DiscoveryPreviewButton = ({
    album,
    isPlaying,
    isUnavailable,
    onPlay,
    onStop,
    track,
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
            await onPlay(
                {
                    album: album.title,
                    artist: track.artist ?? album.artist,
                    durationMs: track.durationMs,
                    title: track.title,
                },
                track.id,
            );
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
            tooltip={{ label }}
            variant="subtle"
        />
    );
};
