import { createContext, useContext } from 'react';
import type { ContentSource, PublicationContent } from '@productbook/shared';

export interface BookContextValue {
  source: ContentSource;
  content: PublicationContent;
}

export const BookContext = createContext<BookContextValue | null>(null);

export function useBook(): BookContextValue {
  const v = useContext(BookContext);
  if (!v) throw new Error('ReadOnlyProductBook: 缺少 BookContext，请在 ReadOnlyProductBook 内使用');
  return v;
}
