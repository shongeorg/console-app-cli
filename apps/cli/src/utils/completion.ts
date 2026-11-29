export function createCommandCompleter(
  commands: readonly string[],
): (line: string) => [string[], string] {
  const tokens = [...new Set(commands)];
  return (line: string): [string[], string] => {
    const prefix = line.trimStart();
    const hits = tokens.filter((token) => token.toLowerCase().startsWith(prefix.toLowerCase()));
    return [hits.length > 0 ? hits : tokens, line];
  };
}
