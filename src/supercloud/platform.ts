declare const __OPENAEC_PLATFORM__: boolean | undefined;

/** True in the platform build for the SuperCloud workplace (`vite build --mode platform`). */
export const isPlatformBuild = typeof __OPENAEC_PLATFORM__ !== 'undefined' && __OPENAEC_PLATFORM__;

/** A file of the public folder, relative in the platform build so it loads under /werkplek/app/paint/. */
export const publicAsset = (path: string) => `${import.meta.env?.BASE_URL ?? '/'}${path.replace(/^\//, '')}`;
