import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { TextAction } from './Access';
import { useTypography } from './Primitives';

export function useCatalogPages() {
  const [cursors, setCursors] = useState<string[]>([]);
  return {
    after: cursors.at(-1),
    visited: cursors,
    previous: () => setCursors((current) => current.slice(0, -1)),
    next: (cursor: string) => setCursors((current) => current.includes(cursor) ? current : [...current, cursor]),
    reset: () => setCursors([]),
  };
}

export function CatalogPageActions({ pages, next, more, searchHint, onChange }: {
  pages: ReturnType<typeof useCatalogPages>;
  next?: string | null;
  more: boolean;
  searchHint: string;
  onChange?: () => void;
}) {
  const type = useTypography();
  const canAdvance = next && !pages.visited.includes(next);
  if (!pages.after && !more) return null;
  return <>
    {pages.after || canAdvance ? <View style={styles.actions}>
      {pages.after ? <TextAction label="Previous choices" onPress={() => { onChange?.(); pages.previous(); }} /> : null}
      {canAdvance ? <TextAction label="More choices" onPress={() => { onChange?.(); pages.next(next); }} /> : null}
    </View> : null}
    {more && !canAdvance ? <Text style={type.caption}>{searchHint}</Text> : null}
  </>;
}

const styles = StyleSheet.create({ actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 } });
