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

export const drawingAttribute = 'openaec::paint::drawing';
export const objectAttribute = 'openaec::paint::object';
const integer = { dataType: 'Integer' }, real = { dataType: 'Real' }, string = { dataType: 'String' }, boolean = { dataType: 'Boolean' };
const optional = <T extends object>(value: T) => ({ ...value, optional: true });
const object = (values: Record<string, object>) => ({ dataType: 'Object', objectRestrictions: { values } });
const options = (...values: string[]) => ({ dataType: 'Enum', enumRestrictions: { options: values } });
const point = object({ x: real, y: real });
/** The canvas of an editable drawing. Its children are the objects on it. */
export const drawingDefinition = { value: object({ version: integer, name: string, width: integer, height: integer, background: string, retainVectors: boolean }) };
/** One object on the canvas: the fields of an operation in shared/document.ts (its `id` is the path of the node), and `order`: what is higher lies on top. */
export const objectDefinition = {
  value: object({
    order: real, on: optional(string),
    type: options('brush', 'eraser', 'line', 'rectangle', 'ellipse', 'text', 'fill', 'image'),
    color: optional(string), size: optional(real), opacity: optional(real), filled: optional(boolean),
    transform: optional({ dataType: 'Array', arrayRestrictions: { min: 6, max: 6, value: real } }),
    points: optional({ dataType: 'Array', arrayRestrictions: { min: 1, value: point } }),
    from: optional(point), to: optional(point), at: optional(point),
    text: optional(string), fontFamily: optional(options('sans-serif', 'serif', 'monospace')), bold: optional(boolean),
    data: optional(string), sourceSize: optional(object({ width: integer, height: integer })),
    region: optional(object({ data: string, x: integer, y: integer, width: integer, height: integer })),
  }),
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
