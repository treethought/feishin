import { ChangeEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { TextInput } from '/@/shared/components/text-input/text-input';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';

const DEBOUNCE_MS = 300;

interface DiscoverySearchInputProps {
    onChange: (query: string) => void;
}

export const DiscoverySearchInput = ({ onChange }: DiscoverySearchInputProps) => {
    const { t } = useTranslation();
    const [input, setInput] = useState('');
    const [debouncedInput] = useDebouncedValue(input, DEBOUNCE_MS);

    // The debounced value drives the query, so the handler is held in a ref to
    // keep an inline arrow from the parent out of the effect dependencies.
    const onChangeRef = useRef(onChange);

    useEffect(() => {
        onChangeRef.current = onChange;
    }, [onChange]);

    useEffect(() => {
        if (debouncedInput !== undefined) {
            onChangeRef.current(debouncedInput);
        }
    }, [debouncedInput]);

    const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
        setInput(event.currentTarget.value);
    };

    return (
        <TextInput
            aria-label={t('page.discovery.search')}
            onChange={handleChange}
            placeholder={t('page.discovery.searchPlaceholder')}
            value={input}
            width="20rem"
        />
    );
};
