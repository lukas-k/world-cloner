/** How a block and its properties are looked up in the table of Bedrock names. */
export function blockKey(name: string, props: Record<string, string> | undefined): string {
  const list = Object.entries(props ?? {})
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`);
  return list.length > 0 ? `${name}[${list.join(',')}]` : name;
}

/** The oldest Bedrock Edition that knows the blocks of the table by these names. */
export const BEDROCK_VERSION_NAME = '1.26.70';
