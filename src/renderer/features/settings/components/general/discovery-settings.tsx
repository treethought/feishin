import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import {
    useDiscoverySettings,
    useLastfmApiKey,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { PasswordInput } from '/@/shared/components/password-input/password-input';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { DiscoveryProviderMode } from '/@/shared/types/discovery-types';

const PROVIDER_MODE_LABELS: Record<DiscoveryProviderMode, string> = {
    both: 'setting.discoveryProviderMode_optionBoth',
    lastfm: 'setting.discoveryProviderMode_optionLastfm',
    metabrainz: 'setting.discoveryProviderMode_optionMetabrainz',
};

const PROVIDER_MODE_DESCRIPTIONS: Record<DiscoveryProviderMode, string> = {
    both: 'setting.discoveryProviderMode_descriptionBoth',
    lastfm: 'setting.discoveryProviderMode_descriptionLastfm',
    metabrainz: 'setting.discoveryProviderMode_descriptionMetabrainz',
};

const PROVIDER_MODES: DiscoveryProviderMode[] = ['metabrainz', 'lastfm', 'both'];

export const DiscoverySettings = memo(() => {
    const { t } = useTranslation();
    const settings = useDiscoverySettings();
    const lastfmApiKey = useLastfmApiKey();
    const { setSettings } = useSettingsStoreActions();

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    aria-label={t('setting.discoveryEnable')}
                    defaultChecked={settings.enabled}
                    onChange={(e) => {
                        setSettings({ discovery: { enabled: e.currentTarget.checked } });
                    }}
                />
            ),
            description: t('setting.discoveryEnable', { context: 'description' }),
            title: t('setting.discoveryEnable'),
        },
        {
            control: (
                <TextInput
                    aria-label={t('setting.discoveryBackendUrl')}
                    defaultValue={settings.backendUrl}
                    onChange={(e) => {
                        setSettings({ discovery: { backendUrl: e.currentTarget.value } });
                    }}
                    placeholder="http://127.0.0.1:5180"
                    width="20rem"
                />
            ),
            description: t('setting.discoveryBackendUrl', { context: 'description' }),
            isHidden: !settings.enabled,
            title: t('setting.discoveryBackendUrl'),
        },
        {
            control: (
                <PasswordInput
                    aria-label={t('setting.discoveryBackendApiKey')}
                    defaultValue={settings.backendApiKey}
                    onChange={(e) => {
                        setSettings({ discovery: { backendApiKey: e.currentTarget.value } });
                    }}
                    width="20rem"
                />
            ),
            description: t('setting.discoveryBackendApiKey', { context: 'description' }),
            isHidden: !settings.enabled,
            title: t('setting.discoveryBackendApiKey'),
        },
        {
            control: (
                <Select
                    aria-label={t('setting.discoveryProviderMode')}
                    data={PROVIDER_MODES.map((mode) => ({
                        label: t(PROVIDER_MODE_LABELS[mode]),
                        value: mode,
                    }))}
                    defaultValue={settings.providerMode}
                    onChange={(value) => {
                        if (!value) {
                            return;
                        }

                        setSettings({
                            discovery: { providerMode: value as DiscoveryProviderMode },
                        });
                    }}
                    width="20rem"
                />
            ),
            description: t(PROVIDER_MODE_DESCRIPTIONS[settings.providerMode]),
            isHidden: !settings.enabled,
            title: t('setting.discoveryProviderMode'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.discoveryShowSitewideFeeds')}
                    defaultChecked={settings.showSitewideFeeds}
                    onChange={(e) => {
                        setSettings({
                            discovery: { showSitewideFeeds: e.currentTarget.checked },
                        });
                    }}
                />
            ),
            description: t('setting.discoveryShowSitewideFeeds', { context: 'description' }),
            isHidden: !settings.enabled,
            title: t('setting.discoveryShowSitewideFeeds'),
        },
        {
            control: (
                <TextInput
                    aria-label={t('setting.discoveryListenbrainzUsername')}
                    defaultValue={settings.listenbrainzUsername}
                    onChange={(e) => {
                        setSettings({
                            discovery: { listenbrainzUsername: e.currentTarget.value },
                        });
                    }}
                    width="20rem"
                />
            ),
            description: t('setting.discoveryListenbrainzUsername', { context: 'description' }),
            isHidden: !settings.enabled,
            title: t('setting.discoveryListenbrainzUsername'),
        },
        {
            control: (
                <TextInput
                    aria-label={t('setting.discoveryLastfmUsername')}
                    defaultValue={settings.lastfmUsername}
                    onChange={(e) => {
                        setSettings({ discovery: { lastfmUsername: e.currentTarget.value } });
                    }}
                    width="20rem"
                />
            ),
            description: t('setting.discoveryLastfmUsername', {
                context: 'description',
                keyStatus: lastfmApiKey
                    ? t('setting.discoveryLastfmApiKeySet')
                    : t('setting.discoveryLastfmApiKeyUnset'),
            }),
            isHidden: !settings.enabled,
            title: t('setting.discoveryLastfmUsername'),
        },
    ];

    return <SettingsSection options={options} title={t('setting.discovery')} />;
});
