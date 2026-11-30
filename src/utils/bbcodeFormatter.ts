import { isMobile } from './format';
import type { RichInputSelection } from './richInput';

export type FormatterBasicTag = 'mask' | 'b' | 'i' | 'u' | 's' | 'code';

export const INLINE_FORMATTER_MEDIA_QUERY = '(hover: none) and (pointer: coarse)';

/**
 * 判断当前运行环境是否应使用贴合输入区的内联格式工具条（移动端 / iPadOS / 粗指针触屏）。
 * 这些设备上系统会在选区正上方弹出 Cut/Copy 菜单，悬浮气泡会与之冲突。
 */
export function shouldUseInlineFormatter(): boolean {
    if (typeof window === 'undefined') return false;
    if (isMobile()) return true;

    const nav = typeof navigator !== 'undefined' ? navigator : undefined;
    if (nav && nav.maxTouchPoints > 1 && /Macintosh/i.test(nav.userAgent)) {
        return true;
    }

    return window.matchMedia?.(INLINE_FORMATTER_MEDIA_QUERY).matches ?? false;
}

interface TagSpan {
    tag: FormatterBasicTag;
    openStart: number;
    openEnd: number;
    closeStart: number;
    closeEnd: number;
}

const FORMATTER_TAGS: readonly FormatterBasicTag[] = ['mask', 'b', 'i', 'u', 's', 'code'];

function isValidSelection(text: string, selection: RichInputSelection | null | undefined): selection is RichInputSelection {
    if (!selection) return false;
    return (
        Number.isInteger(selection.start) &&
        Number.isInteger(selection.end) &&
        selection.start >= 0 &&
        selection.start < selection.end &&
        selection.end <= text.length
    );
}

/**
 * 收集紧贴选区外侧成对包裹的 BBCode 标签，以及选区本身恰好首尾匹配的单个标签。
 */
function collectWrappingSpans(text: string, selection: RichInputSelection): TagSpan[] {
    const spans: TagSpan[] = [];
    let left = selection.start;
    let right = selection.end;

    // 先向外逐层剥离紧贴选区边界的 [tag]...[/tag]
    while (true) {
        const before = text.slice(0, left);
        const after = text.slice(right);
        let matched: TagSpan | null = null;

        for (const tag of FORMATTER_TAGS) {
            const openTag = `[${tag}]`;
            const closeTag = `[/${tag}]`;
            if (
                before.toLowerCase().endsWith(openTag) &&
                after.toLowerCase().startsWith(closeTag)
            ) {
                matched = {
                    tag,
                    openStart: left - openTag.length,
                    openEnd: left,
                    closeStart: right,
                    closeEnd: right + closeTag.length,
                };
                break;
            }
        }

        if (!matched) break;
        spans.push(matched);
        left = matched.openStart;
        right = matched.closeEnd;
    }

    // 再检查选区内部是否恰好是单个完整的 [tag]...[/tag]
    const selected = text.slice(selection.start, selection.end);
    for (const tag of FORMATTER_TAGS) {
        const openTag = `[${tag}]`;
        const closeTag = `[/${tag}]`;
        const lower = selected.toLowerCase();
        if (lower.startsWith(openTag) && lower.endsWith(closeTag) && selected.length > openTag.length + closeTag.length) {
            const inner = lower.slice(openTag.length, selected.length - closeTag.length);
            if (!inner.includes(closeTag) && !spans.some((span) => span.tag === tag)) {
                spans.push({
                    tag,
                    openStart: selection.start,
                    openEnd: selection.start + openTag.length,
                    closeStart: selection.end - closeTag.length,
                    closeEnd: selection.end,
                });
            }
            break;
        }
    }

    return spans;
}

/**
 * 返回当前选区已经生效的格式标签集合，用于高亮工具栏按钮状态。
 */
export function getWrappingFormatTags(
    text: string,
    selection: RichInputSelection | null | undefined
): Set<FormatterBasicTag> {
    if (!isValidSelection(text, selection)) {
        return new Set();
    }
    return new Set(collectWrappingSpans(text, selection).map((span) => span.tag));
}

/**
 * 为选区切换指定 BBCode 标签：若已成对包裹则取消包裹，否则包裹并保留内层文本选中状态。
 */
export function toggleBBCodeTag(
    text: string,
    selection: RichInputSelection | null | undefined,
    tag: FormatterBasicTag
): { text: string; selection: RichInputSelection } | null {
    if (!isValidSelection(text, selection)) {
        return null;
    }

    const existing = collectWrappingSpans(text, selection).find((span) => span.tag === tag);
    if (existing) {
        const openLen = existing.openEnd - existing.openStart;
        const closeLen = existing.closeEnd - existing.closeStart;
        const nextText =
            text.slice(0, existing.openStart) +
            text.slice(existing.openEnd, existing.closeStart) +
            text.slice(existing.closeEnd);

        const isDirectSelectionSpan =
            existing.openStart === selection.start && existing.closeEnd === selection.end;

        return {
            text: nextText,
            selection: isDirectSelectionSpan
                ? {
                    start: selection.start,
                    end: selection.end - openLen - closeLen,
                }
                : {
                    start: selection.start - openLen,
                    end: selection.end - openLen,
                },
        };
    }

    const openTag = `[${tag}]`;
    const closeTag = `[/${tag}]`;
    const before = text.slice(0, selection.start);
    const selected = text.slice(selection.start, selection.end);
    const after = text.slice(selection.end);

    return {
        text: `${before}${openTag}${selected}${closeTag}${after}`,
        selection: {
            start: selection.start + openTag.length,
            end: selection.end + openTag.length,
        },
    };
}

/**
 * 在空选区光标处插入成对 BBCode 标签，并将光标停在标签内部方便直接输入。
 */
export function insertEmptyBBCodeTag(
    text: string,
    offset: number,
    tag: FormatterBasicTag
): { text: string; selection: RichInputSelection } | null {
    if (!Number.isInteger(offset) || offset < 0 || offset > text.length) {
        return null;
    }

    const openTag = `[${tag}]`;
    const closeTag = `[/${tag}]`;
    const before = text.slice(0, offset);
    const after = text.slice(offset);
    const caret = offset + openTag.length;

    return {
        text: `${before}${openTag}${closeTag}${after}`,
        selection: { start: caret, end: caret },
    };
}

/**
 * 为选区添加 [url=...]...[/url] 链接标签；空选区且允许时直接插入以 URL 为文本的可点击链接。
 */
export function applyBBCodeLink(
    text: string,
    selection: RichInputSelection | null | undefined,
    rawUrl: string,
    options: { collapseToEnd?: boolean; allowEmptySelection?: boolean } = {}
): { text: string; selection: RichInputSelection } | null {
    const url = rawUrl.trim();
    if (!url || !selection) {
        return null;
    }

    const isCollapsed =
        options.allowEmptySelection &&
        Number.isInteger(selection.start) &&
        selection.start === selection.end &&
        selection.start >= 0 &&
        selection.start <= text.length;

    if (!isCollapsed && !isValidSelection(text, selection)) {
        return null;
    }

    const before = text.slice(0, selection.start);
    const selected = isCollapsed ? url : text.slice(selection.start, selection.end);
    const after = text.slice(selection.end);
    const wrapped = `[url=${url}]${selected}[/url]`;
    const end = selection.start + wrapped.length;

    return {
        text: `${before}${wrapped}${after}`,
        selection: options.collapseToEnd || isCollapsed
            ? { start: end, end }
            : { start: selection.start, end },
    };
}
