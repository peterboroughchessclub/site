/**
 * A phone opens its camera only right after a tap, so the club's list of fixtures takes the photo itself. It waits here
 * until the scanner has opened. Club_site/src/league/Fixtures.tsx puts it in, and nothing leaves the device.
 */
const PLACE = 'fixture-photo';
const KEY = '/fixture-photo';

/** Rejects where the browser cannot keep it. */
export async function leavePhoto(photo: Blob): Promise<void> {
  const place = await caches.open(PLACE);
  await place.put(KEY, new Response(photo, { headers: { 'Content-Type': photo.type || 'image/jpeg' } }));
}

/** The photo that was left, if any. It stays until `clearPhoto`, in case the page closes in between. */
export async function findPhoto(): Promise<Blob | null> {
  const found = await (await caches.open(PLACE)).match(KEY);
  return found ? found.blob() : null;
}

export async function clearPhoto(): Promise<void> {
  await caches.delete(PLACE);
}
