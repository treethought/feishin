import { Suspense, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './downloads-route.module.css';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { DiscoveryQueue } from '/@/renderer/features/discovery/components/discovery-queue';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useDiscoverySettings } from '/@/renderer/store/settings.store';
import { Center } from '/@/shared/components/center/center';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Text } from '/@/shared/components/text/text';

const DownloadsPage = () => {
    const { t } = useTranslation();
    const { backendApiKey, backendUrl } = useDiscoverySettings();

    const config = useMemo(
        () => ({ apiKey: backendApiKey, baseUrl: backendUrl }),
        [backendApiKey, backendUrl],
    );

    // The queue renders nothing without a backend, which reads as a broken page
    // when it is the page's only content, so the page owns its unconfigured state.
    const isBackendConfigured = Boolean(backendUrl) && Boolean(backendApiKey);

    return (
        <AnimatedPage>
            <PageHeader>
                <LibraryHeaderBar>
                    <LibraryHeaderBar.Title>{t('page.downloads.title')}</LibraryHeaderBar.Title>
                </LibraryHeaderBar>
            </PageHeader>
            <div className={styles.content}>
                {isBackendConfigured ? (
                    <DiscoveryQueue config={config} />
                ) : (
                    <Center className={styles.notice}>
                        <Text isMuted size="sm">
                            {t('page.downloads.backendNotConfigured')}
                        </Text>
                    </Center>
                )}
            </div>
        </AnimatedPage>
    );
};

const DownloadsRoute = () => {
    return (
        <PageErrorBoundary>
            <Suspense fallback={<Spinner container />}>
                <DownloadsPage />
            </Suspense>
        </PageErrorBoundary>
    );
};

export default DownloadsRoute;
