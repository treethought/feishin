import { Suspense, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './downloads-route.module.css';

import { PageHeader } from '/@/renderer/components/page-header/page-header';
import { DiscoveryQueue } from '/@/renderer/features/discovery/components/discovery-queue';
import { DiscoveryWantedList } from '/@/renderer/features/discovery/components/discovery-wanted-list';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useDiscoverySettings } from '/@/renderer/store/settings.store';
import { Center } from '/@/shared/components/center/center';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Tabs } from '/@/shared/components/tabs/tabs';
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
                {/* The queue stays the default tab: the wanted list is a place to
                    return to, not the reason to open this page. */}
                <Tabs defaultValue="downloads">
                    <Tabs.List>
                        <Tabs.Tab value="downloads">{t('page.downloads.tabDownloads')}</Tabs.Tab>
                        <Tabs.Tab value="wanted">{t('page.downloads.tabWanted')}</Tabs.Tab>
                    </Tabs.List>
                    <Tabs.Panel value="downloads">
                        {isBackendConfigured ? (
                            <DiscoveryQueue config={config} />
                        ) : (
                            <Center className={styles.notice}>
                                <Text isMuted size="sm">
                                    {t('page.downloads.backendNotConfigured')}
                                </Text>
                            </Center>
                        )}
                    </Tabs.Panel>
                    <Tabs.Panel value="wanted">
                        {/* Wanted entries exist without a backend, so the list is
                            always rendered and the download panel inside a row
                            explains the missing backend on its own. */}
                        <DiscoveryWantedList />
                    </Tabs.Panel>
                </Tabs>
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
