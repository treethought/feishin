import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useDiscoverySettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { PasswordInput } from '/@/shared/components/password-input/password-input';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { TextInput } from '/@/shared/components/text-input/text-input';
import {
    METADATA_PROVIDER_CAPABILITIES,
    MetadataProviderId,
} from '/@/shared/types/discovery-types';

const PROVIDER_LABELS: Record<MetadataProviderId, string> = {
    listenbrainz: 'setting.discoveryProviderListenbrainz',
    musicbrainz: 'setting.discoveryProviderMusicbrainz',
};

const SEARCH_PROVIDER_IDS = (
    Object.keys(METADATA_PROVIDER_CAPABILITIES) as MetadataProviderId[]
).filter((providerId) => METADATA_PROVIDER_CAPABILITIES[providerId].catalog);

export const DiscoverySettings = memo(() => {
    const { t } = useTranslation();
    const settings = useDiscoverySettings();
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
                    aria-label={t('setting.discoveryMetadataProvider')}
                    data={SEARCH_PROVIDER_IDS.map((providerId) => ({
                        label: t(PROVIDER_LABELS[providerId]),
                        value: providerId,
                    }))}
                    defaultValue={settings.metadataProvider}
                    onChange={(value) => {
                        if (!value) {
                            return;
                        }

                        setSettings({
                            discovery: { metadataProvider: value as MetadataProviderId },
                        });
                    }}
                    width="20rem"
                />
            ),
            description: t('setting.discoveryMetadataProvider', { context: 'description' }),
            isHidden: !settings.enabled,
            title: t('setting.discoveryMetadataProvider'),
        },
    ];

    return <SettingsSection options={options} title={t('setting.discovery')} />;
});
