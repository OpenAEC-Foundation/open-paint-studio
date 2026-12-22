// The shared OpenAEC IFCX schema (https://github.com/OpenAEC-Foundation/ifcx-schema). Paint uses last week's release
// with a fixed version number; raise it here, on purpose, never automatically.
export const schemaVersion = '2026.52.0';
const releaseUri = (version: string) => `https://github.com/OpenAEC-Foundation/ifcx-schema/releases/download/v${version}/openaec.ifcx`;
export const schemaUri = releaseUri(schemaVersion);

export const rasterAttribute = 'openaec::paint::rasterImage';
/** The same definition as parts/open-paint-studio.ifcx in ifcx-schema: two different ones are a conflict there. */
export const rasterDefinition = {
  value: {
    dataType: 'Object',
    objectRestrictions: {
      values: {
        version: { dataType: 'Integer' },
        name: { dataType: 'String' },
        width: { dataType: 'Integer' },
        height: { dataType: 'Integer' },
        mimeType: { dataType: 'Enum', enumRestrictions: { options: ['image/png'] } },
        uri: { dataType: 'String' },
      },
    },
  },
};

/**
 * The OpenAEC schema version a file records: `header.openaecSchema`, otherwise the release in `imports`. Undefined for
 * files from before the shared schema, or with a value that is no version: that never stops a file from opening.
 */
export function schemaVersionOf(file: { header?: unknown; imports?: unknown }): string | undefined {
  const version = (value: unknown) => typeof value === 'string' && /^\d{4}\.\d{1,2}\.\d{1,6}$/.test(value) ? value : undefined;
  const recorded = version((file.header as { openaecSchema?: unknown } | undefined)?.openaecSchema);
  if (recorded || !Array.isArray(file.imports)) return recorded;
  for (const item of file.imports as ({ uri?: unknown } | null)[]) {
    const found = version(typeof item?.uri === 'string' ? /\/ifcx-schema\/releases\/download\/v([^/]+)\/openaec\.ifcx$/.exec(item.uri)?.[1] : undefined);
    if (found) return found;
  }
  return undefined;
}
