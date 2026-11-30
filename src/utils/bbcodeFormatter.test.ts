import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    applyBBCodeLink,
    getWrappingFormatTags,
    insertEmptyBBCodeTag,
    shouldUseInlineFormatter,
    toggleBBCodeTag,
} from './bbcodeFormatter';

describe('bbcodeFormatter', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('wraps selected text with BBCode and keeps inner text selected', () => {
        const result = toggleBBCodeTag('你好世界', { start: 0, end: 2 }, 'u');
        expect(result).toEqual({
            text: '[u]你好[/u]世界',
            selection: { start: 3, end: 5 },
        });
    });

    it('supports stacking multiple tags and toggling any outer/inner tag off', () => {
        const first = toggleBBCodeTag('你好', { start: 0, end: 2 }, 'u')!;
        const second = toggleBBCodeTag(first.text, first.selection, 'b')!;

        expect(second).toEqual({
            text: '[u][b]你好[/b][/u]',
            selection: { start: 6, end: 8 },
        });

        expect(Array.from(getWrappingFormatTags(second.text, second.selection)).sort()).toEqual(['b', 'u']);

        const unwrappedOuter = toggleBBCodeTag(second.text, second.selection, 'u');
        expect(unwrappedOuter).toEqual({
            text: '[b]你好[/b]',
            selection: { start: 3, end: 5 },
        });

        const unwrappedInnerFromStack = toggleBBCodeTag(second.text, second.selection, 'b');
        expect(unwrappedInnerFromStack).toEqual({
            text: '[u]你好[/u]',
            selection: { start: 3, end: 5 },
        });

        const unwrappedRemaining = toggleBBCodeTag(unwrappedOuter!.text, unwrappedOuter!.selection, 'b');
        expect(unwrappedRemaining).toEqual({
            text: '你好',
            selection: { start: 0, end: 2 },
        });
    });

    it('unwraps when the selection itself includes the matching tags, without crossing separate pairs', () => {
        expect(toggleBBCodeTag('[u]你好[/u]', { start: 0, end: 9 }, 'u')).toEqual({
            text: '你好',
            selection: { start: 0, end: 2 },
        });

        expect(toggleBBCodeTag('[u]你好[/u] [u]世界[/u]', { start: 0, end: 19 }, 'u')).toEqual({
            text: '[u][u]你好[/u] [u]世界[/u][/u]',
            selection: { start: 3, end: 22 },
        });
    });

    it('returns null for empty or out-of-range selections', () => {
        expect(toggleBBCodeTag('你好', { start: 1, end: 1 }, 'b')).toBeNull();
        expect(toggleBBCodeTag('你好', { start: 0, end: 5 }, 'b')).toBeNull();
        expect(getWrappingFormatTags('你好', { start: 0, end: 0 }).size).toBe(0);
    });

    it('wraps selected text with url BBCode and optionally collapses cursor to end', () => {
        expect(applyBBCodeLink('点这里打开', { start: 1, end: 3 }, ' https://bgm.tv ')).toEqual({
            text: '点[url=https://bgm.tv]这里[/url]打开',
            selection: { start: 1, end: 29 },
        });

        expect(
            applyBBCodeLink('点这里打开', { start: 1, end: 3 }, 'https://bgm.tv', { collapseToEnd: true })
        ).toEqual({
            text: '点[url=https://bgm.tv]这里[/url]打开',
            selection: { start: 29, end: 29 },
        });

        expect(applyBBCodeLink('点这里打开', { start: 1, end: 3 }, '   ')).toBeNull();
        expect(
            applyBBCodeLink('看看 ', { start: 3, end: 3 }, 'https://bgm.tv', { allowEmptySelection: true })
        ).toEqual({
            text: '看看 [url=https://bgm.tv]https://bgm.tv[/url]',
            selection: { start: 43, end: 43 },
        });
    });

    it('inserts empty BBCode pair and places caret inside when selection is collapsed', () => {
        expect(insertEmptyBBCodeTag('hello ', 6, 'u')).toEqual({
            text: 'hello [u][/u]',
            selection: { start: 9, end: 9 },
        });
        expect(insertEmptyBBCodeTag('hello', 9, 'u')).toBeNull();
    });

    it('detects iOS, iPadOS desktop-mode UA, and coarse touch pointers for inline mode', () => {
        vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
        vi.stubGlobal('navigator', {
            userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
            maxTouchPoints: 5,
        });
        expect(shouldUseInlineFormatter()).toBe(true);

        vi.stubGlobal('navigator', {
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
            maxTouchPoints: 5,
        });
        expect(shouldUseInlineFormatter()).toBe(true);

        vi.stubGlobal('navigator', {
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            maxTouchPoints: 0,
        });
        expect(shouldUseInlineFormatter()).toBe(false);

        vi.stubGlobal('window', { matchMedia: () => ({ matches: true }) });
        expect(shouldUseInlineFormatter()).toBe(true);
    });
});
