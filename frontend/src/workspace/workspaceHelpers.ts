export interface SkippedRecord {
  key: string;
  kind: 'task' | 'habit';
  id: string;
  error: unknown;
}

export function mapRecordsSafely<TInput extends { id?: unknown }, TOutput>(
  items: TInput[],
  kind: 'task' | 'habit',
  transform: (item: TInput) => TOutput,
  skipped: SkippedRecord[],
): TOutput[] {
  const result: TOutput[] = [];
  for (const [index, item] of items.entries()) {
    try {
      result.push(transform(item));
    } catch (error) {
      const id = typeof item?.id === 'string' && item.id ? item.id : `index-${index}`;
      skipped.push({ key: `${kind}:${id}`, kind, id, error });
    }
  }
  return result;
}
