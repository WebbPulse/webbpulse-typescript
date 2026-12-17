import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { createDocumentMeta, type PageMeta } from './meta';

describe('useDocumentMeta without a window', () => {
  it('hands the resolved metadata to the prerender sink', () => {
    expect(typeof window).toBe('undefined');
    const { useDocumentMeta, DocumentMetaSink } = createDocumentMeta({
      name: 'Example',
      origin: 'https://example.com',
      defaultDescription: 'Default.',
      usePathname: () => '/blog/',
    });

    /**
     * A page that sets its metadata and renders nothing.
     *
     * @returns Nothing.
     */
    function Page(): null {
      useDocumentMeta({ title: 'Blog' });
      return null;
    }

    const collected: PageMeta[] = [];
    renderToString(
      createElement(
        DocumentMetaSink.Provider,
        { value: (meta: PageMeta) => collected.push(meta) },
        createElement(Page)
      )
    );

    expect(collected.at(-1)).toEqual({
      title: 'Blog | Example',
      description: 'Default.',
      canonicalUrl: 'https://example.com/blog',
      noindex: false,
    });
  });
});
