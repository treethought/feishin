import merge from 'lodash/merge';
import { createJSONStorage, devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { shallow } from 'zustand/shallow';
import { createWithEqualityFn } from 'zustand/traditional';

import { idbStateStorage } from '/@/renderer/store/utils';
import { DiscoveryAlbum } from '/@/shared/types/discovery-types';

/**
 * One album the user wants but could not download yet. The album is stored in
 * full rather than by id so the list can render a title, artist, year, and cover
 * without asking a metadata provider again.
 */
export interface WishlistEntry {
    addedAt: string;
    album: DiscoveryAlbum;
    attempts: number;
    id: string;
    lastAttemptAt: null | string;
    trackTitles: string[];
}

export interface WishlistStoreSlice extends WishlistStoreState {
    actions: {
        add: (album: DiscoveryAlbum, trackTitles: string[]) => void;
        recordAttempt: (id: string) => void;
        remove: (id: string) => void;
    };
}

export interface WishlistStoreState {
    entries: Record<string, WishlistEntry>;
}

/**
 * A wanted album outlives the search that found it, so its id has to come from
 * the album itself. Provider plus album id stays stable across sessions, which
 * makes re-adding an album an update instead of a duplicate row.
 */
export const wishlistEntryId = (album: DiscoveryAlbum): string => `${album.providerId}-${album.id}`;

const initialState: WishlistStoreState = {
    entries: {},
};

export const useWishlistStore = createWithEqualityFn<WishlistStoreSlice>()(
    persist(
        devtools(
            immer((set) => ({
                ...initialState,
                actions: {
                    add: (album, trackTitles) => {
                        const id = wishlistEntryId(album);

                        set((state) => {
                            const existing = state.entries[id];

                            if (existing) {
                                // A later search can return better art or a year the
                                // first result was missing, so the album is refreshed
                                // while the wanted-on date and attempt history stay.
                                existing.album = album;
                                existing.trackTitles = trackTitles;
                                return;
                            }

                            state.entries[id] = {
                                addedAt: new Date().toISOString(),
                                album,
                                attempts: 0,
                                id,
                                lastAttemptAt: null,
                                trackTitles,
                            };
                        });
                    },
                    recordAttempt: (id) => {
                        set((state) => {
                            const entry = state.entries[id];

                            if (!entry) {
                                return;
                            }

                            entry.attempts += 1;
                            entry.lastAttemptAt = new Date().toISOString();
                        });
                    },
                    remove: (id) => {
                        set((state) => {
                            delete state.entries[id];
                        });
                    },
                },
            })),
            { name: 'store_discovery_wishlist' },
        ),
        {
            merge: (persistedState, currentState) => merge(currentState, persistedState),
            name: 'store_discovery_wishlist',
            // Wanted albums are user data that must survive a reload, and IndexedDB
            // is the app's store for that. It also stays clear of the localStorage
            // quota that a growing album list could reach.
            storage: createJSONStorage(() => idbStateStorage),
            version: 1,
        },
    ),
);

export const useWishlistStoreActions = () => useWishlistStore((state) => state.actions);

/**
 * Insertion order is the order the user wanted the albums, so the list keeps the
 * record's key order instead of sorting.
 */
export const useWishlistEntries = () =>
    useWishlistStore((state) => Object.values(state.entries), shallow);
