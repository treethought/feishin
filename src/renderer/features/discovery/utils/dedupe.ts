import { DiscoveryAlbum } from '/@/shared/types/discovery-types';

/**
 * MusicBrainz release groups and Last.fm albums share no identifier, so a merged
 * result list can only tell that two entries are the same release by comparing
 * names. Accents, punctuation, and casing all differ between the two catalogs
 * ("Björk" / "Bjork", "OK Computer" / "OK computer"), so the key flattens them.
 */
const normalize = (value: string): string =>
    value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s]/gu, '')
        .replace(/\s+/g, ' ')
        .trim();

/**
 * Exported because the same question ("is this the same release?") comes up when
 * a download lands and the library is asked whether the album arrived. The
 * caller passes whichever pair of names it has, so the key is not tied to a
 * provider's album type.
 */
export const albumKey = (album: Pick<DiscoveryAlbum, 'artist' | 'title'>): string =>
    `${normalize(album.artist)}|${normalize(album.title)}`;

/**
 * Keeps the first occurrence of each artist and title pair, so the provider that
 * was queried first decides which catalog's cover art and ids win.
 */
export const dedupeAlbums = (albums: DiscoveryAlbum[]): DiscoveryAlbum[] => {
    const seen = new Set<string>();

    return albums.filter((album) => {
        const key = albumKey(album);

        if (seen.has(key)) {
            return false;
        }

        seen.add(key);

        return true;
    });
};
