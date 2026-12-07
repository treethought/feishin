import { useQuery } from '@tanstack/react-query';

import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { albumKey } from '/@/renderer/features/discovery/utils/dedupe';
import { useCurrentServerId } from '/@/renderer/store';
import { AlbumListQuery, AlbumListSort, SortOrder } from '/@/shared/types/domain-types';

/**
 * A title search is how the library answers "do you have this release". One page
 * is enough: a release whose title matches appears in the first results, and a
 * release that is not there yet answers with nothing.
 */
const LIBRARY_SEARCH_LIMIT = 25;

interface UseAlbumInLibraryArgs {
    artist: string;
    /** False until the caller has something to check, so no lookup runs early. */
    enabled: boolean;
    title: string;
}

/**
 * Asks the current music server whether a release is in its library. The
 * download backend writes files; only the server can say whether it has scanned
 * them, so this is a library read through the app's album list endpoint rather
 * than a discovery or backend call.
 *
 * Matching reuses the discovery merge key: accents, punctuation, and casing
 * differ between a catalog and a server's tags for the same release.
 */
export const useAlbumInLibrary = ({ artist, enabled, title }: UseAlbumInLibraryArgs) => {
    const serverId = useCurrentServerId();

    const query: AlbumListQuery = {
        limit: LIBRARY_SEARCH_LIMIT,
        searchTerm: title,
        sortBy: AlbumListSort.NAME,
        sortOrder: SortOrder.ASC,
        startIndex: 0,
    };

    const albumQuery = useQuery(
        albumQueries.list({
            options: {
                enabled: enabled && Boolean(serverId) && title.trim().length > 0,
                // A missing server or a failing lookup must leave the panel
                // unchanged, so nothing here retries or throws to an error boundary.
                retry: false,
                throwOnError: false,
            },
            query,
            serverId,
        }),
    );

    const wantedKey = albumKey({ artist, title });

    return {
        isInLibrary: (albumQuery.data?.items ?? []).some(
            (album) => albumKey({ artist: album.albumArtistName, title: album.name }) === wantedKey,
        ),
        refetch: albumQuery.refetch,
    };
};
