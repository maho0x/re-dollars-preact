import { render, type RefObject } from 'preact';
import { useRef, useEffect, useState } from 'preact/hooks';
import { signal } from '@preact/signals';
import {
    iconBack,
    iconBold,
    iconCheck,
    iconCode,
    iconFormatText,
    iconItalic,
    iconLink,
    iconSpoiler,
    iconStrike,
    iconUnderline
} from '@/utils/icons';
import {
    applyBBCodeLink,
    getWrappingFormatTags,
    INLINE_FORMATTER_MEDIA_QUERY,
    insertEmptyBBCodeTag,
    shouldUseInlineFormatter,
    toggleBBCodeTag,
    type FormatterBasicTag,
} from '@/utils/bbcodeFormatter';
import {
    getRichInputSelection,
    type RichInputController,
    type RichInputSelection,
} from '@/utils/richInput';
import { settings } from '@/stores/user';
import type { AttachMenuItem } from './AttachMenu';

// State: text formatter visibility and mode
export const formatterVisible = signal(false);
export const formatterLinkMode = signal(false);
export const formatterManualOpen = signal(false);

interface TextFormatterProps {
    // 兼容 Dollars 的 contentEditable div 与短信输入框的 div 编辑器
    editorRef: RefObject<HTMLElement>;
    inputControllerRef: { current: RichInputController | null };
}

interface TextFormatterLayerProps extends TextFormatterProps {
    mode: 'floating' | 'inline';
}

interface TextFormatterToggleButtonProps {
    disabled?: boolean;
}

const PORTAL_ID = 'dollars-text-formatter-portal';
const BASIC_FORMAT_BUTTONS: ReadonlyArray<readonly [Exclude<FormatterBasicTag, 'mask'>, string, string]> = [
    ['b', '加粗', iconBold],
    ['i', '斜体', iconItalic],
    ['u', '下划线', iconUnderline],
    ['s', '删除线', iconStrike],
    ['code', '等宽代码', iconCode],
];

const activeToggleHandlerRef: { current: (() => void) | null } = { current: null };
const activeInteractionGuardRef: { current: (() => void) | null } = { current: null };

export interface ComposerLayout {
    isTouchDevice: boolean;
    isInlineFormatter: boolean;
    isTwoRowComposer: boolean;
}

function useIsTouchDevice(): boolean {
    const [isTouchDevice, setIsTouchDevice] = useState(shouldUseInlineFormatter);

    useEffect(() => {
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

        const mediaQuery = window.matchMedia(INLINE_FORMATTER_MEDIA_QUERY);
        const updateMode = () => setIsTouchDevice(shouldUseInlineFormatter());

        updateMode();
        mediaQuery.addEventListener?.('change', updateMode);
        return () => mediaQuery.removeEventListener?.('change', updateMode);
    }, []);

    return isTouchDevice;
}

export function useComposerLayout(): ComposerLayout {
    const isTouchDevice = useIsTouchDevice();
    const layoutSetting = settings.value.inputLayout;
    const isTwoRowComposer =
        layoutSetting === 'double'
            ? true
            : layoutSetting === 'single'
                ? false
                : isTouchDevice;

    return {
        isTouchDevice,
        isInlineFormatter: isTouchDevice || isTwoRowComposer,
        isTwoRowComposer,
    };
}

export function guardInlineFormatterInteraction() {
    activeInteractionGuardRef.current?.();
}

export function toggleInlineFormatter() {
    activeToggleHandlerRef.current?.();
}

export function createFormatTextMenuItem(options: {
    disabled?: boolean;
    onSelect?: () => void;
}): AttachMenuItem {
    return {
        id: 'format-text',
        icon: iconFormatText,
        label: '文本格式',
        disabled: options.disabled,
        onPointerDown: guardInlineFormatterInteraction,
        onTouchStart: guardInlineFormatterInteraction,
        onClick: () => {
            options.onSelect?.();
            toggleInlineFormatter();
        },
    };
}

export function TextFormatterToggleButton({ disabled = false }: TextFormatterToggleButtonProps) {
    const { isTwoRowComposer } = useComposerLayout();
    if (!isTwoRowComposer) {
        return null;
    }

    const isActive = formatterVisible.value;

    return (
        <button
            type="button"
            class={`action-btn dollars-format-toggle-btn${isActive ? ' active' : ''}`}
            title="文本格式 (BBCode)"
            aria-pressed={isActive}
            disabled={disabled}
            onPointerDown={guardInlineFormatterInteraction}
            onTouchStart={guardInlineFormatterInteraction}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleInlineFormatter}
            dangerouslySetInnerHTML={{ __html: iconFormatText }}
        />
    );
}

export function TextFormatter({ editorRef, inputControllerRef }: TextFormatterProps) {
    const { isInlineFormatter: isInline } = useComposerLayout();

    useEffect(() => {
        if (isInline) {
            const staleRoot = document.getElementById(PORTAL_ID);
            if (staleRoot) {
                render(null, staleRoot);
                staleRoot.remove();
            }
            return;
        }

        let root = document.getElementById(PORTAL_ID) as HTMLDivElement | null;
        if (!root) {
            root = document.createElement('div');
            root.id = PORTAL_ID;
            document.body.appendChild(root);
        }

        render(
            <TextFormatterLayer mode="floating" editorRef={editorRef} inputControllerRef={inputControllerRef} />,
            root
        );

        return () => {
            render(null, root);
            root.remove();
        };
    }, [editorRef, inputControllerRef, isInline]);

    if (!isInline) {
        return null;
    }

    return <TextFormatterLayer mode="inline" editorRef={editorRef} inputControllerRef={inputControllerRef} />;
}

function TextFormatterLayer({ mode, editorRef, inputControllerRef }: TextFormatterLayerProps) {
    const isInline = mode === 'inline';
    const containerRef = useRef<HTMLDivElement>(null);
    const linkInputRef = useRef<HTMLInputElement>(null);
    const savedRangeRef = useRef<RichInputSelection | null>(null);
    // 保存选区时的输入框内容；内容被程序改写（发送、草稿恢复等不触发 input 事件）后旧选区作废
    const savedValueRef = useRef<string | null>(null);
    // 桌面浮动模式：鼠标拖选过程中不弹出气泡，松开后再判断
    const mouseSelectingRef = useRef(false);
    const suppressedSelectionRef = useRef<RichInputSelection | null>(null);
    // 通过 Aa 按钮收起系统 Cut/Copy 菜单后，保留原选区范围直到用户主动移动光标或重新输入
    const preservedManualSelectionRef = useRef(false);
    const suppressHideUntilRef = useRef(0);
    const hideResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const blurHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const selectionRafRef = useRef<number | null>(null);
    const [activeTags, setActiveTags] = useState<Set<FormatterBasicTag>>(() => new Set());

    function clearPendingTimers() {
        if (hideResetTimerRef.current) {
            clearTimeout(hideResetTimerRef.current);
            hideResetTimerRef.current = null;
        }
        if (blurHideTimerRef.current) {
            clearTimeout(blurHideTimerRef.current);
            blurHideTimerRef.current = null;
        }
        if (selectionRafRef.current !== null) {
            cancelAnimationFrame(selectionRafRef.current);
            selectionRafRef.current = null;
        }
    }

    function saveRange(selection: RichInputSelection | null, value = inputControllerRef.current?.getValue() ?? '') {
        savedRangeRef.current = selection;
        savedValueRef.current = selection ? value : null;
    }

    function getSavedRange(): RichInputSelection | null {
        const selection = savedRangeRef.current;
        if (!selection) return null;
        const value = inputControllerRef.current?.getValue() ?? '';
        if (savedValueRef.current !== value || selection.end > value.length) {
            saveRange(null);
            preservedManualSelectionRef.current = false;
            return null;
        }
        return selection;
    }

    function hide() {
        if (
            !formatterVisible.value &&
            !formatterManualOpen.value &&
            !formatterLinkMode.value &&
            !savedRangeRef.current
        ) {
            return;
        }
        if (hideResetTimerRef.current) {
            clearTimeout(hideResetTimerRef.current);
        }
        formatterVisible.value = false;
        formatterManualOpen.value = false;
        preservedManualSelectionRef.current = false;
        saveRange(null);
        setActiveTags(new Set());
        hideResetTimerRef.current = setTimeout(() => {
            hideResetTimerRef.current = null;
            if (!formatterVisible.value) {
                formatterLinkMode.value = false;
                if (linkInputRef.current) {
                    linkInputRef.current.value = '';
                }
            }
        }, 200);
    }

    function isEditorEditable(editor: HTMLElement | null): editor is HTMLElement {
        if (!editor) return false;
        if (typeof editor.isContentEditable === 'boolean') {
            return editor.isContentEditable;
        }
        const attr = editor.getAttribute('contenteditable');
        return attr !== null && attr.toLowerCase() !== 'false';
    }

    function captureLiveSelection(): RichInputSelection | null {
        const editor = editorRef.current;
        if (!editor) return null;

        const selection = getRichInputSelection(editor);
        if (selection && selection.start !== selection.end) {
            saveRange(selection);
            return selection;
        }
        return null;
    }

    function restoreSelection() {
        const controller = inputControllerRef.current;
        const saved = getSavedRange();
        if (controller && saved) {
            controller.focus();
            controller.setSelection(saved.start, saved.end);
        }
    }

    function show(selection: RichInputSelection) {
        if (hideResetTimerRef.current) {
            clearTimeout(hideResetTimerRef.current);
            hideResetTimerRef.current = null;
        }

        const editor = editorRef.current;
        const el = containerRef.current;
        if (!editor || !el) return;

        if (!isInline) {
            const rect = editor.getBoundingClientRect();
            const width = el.offsetWidth || 260;
            const maxLeft = Math.max(8, window.innerWidth - width - 8);
            const left = Math.min(Math.max(8, rect.left + rect.width / 2 - width / 2), maxLeft);
            const top = Math.max(8, rect.top - 50);
            el.style.top = `${top}px`;
            el.style.left = `${left}px`;
        } else {
            el.style.top = '';
            el.style.left = '';
        }

        saveRange(selection);
        setActiveTags(getWrappingFormatTags(inputControllerRef.current?.getValue() || '', selection));
        formatterVisible.value = true;
    }

    function checkSelection() {
        const editor = editorRef.current;
        if (!isEditorEditable(editor)) {
            hide();
            return;
        }

        const activeEl = document.activeElement;
        const insideFormatter = !!containerRef.current?.contains(activeEl as Node);

        if (formatterLinkMode.value) {
            if (activeEl === editor) {
                formatterLinkMode.value = false;
            } else {
                return;
            }
        }

        if (insideFormatter) {
            return;
        }

        if (Date.now() < suppressHideUntilRef.current) {
            return;
        }

        if (activeEl !== editor) {
            hide();
            return;
        }

        if (!isInline && mouseSelectingRef.current) {
            return;
        }

        const selection = getRichInputSelection(editor);
        if (selection && selection.start !== selection.end) {
            const suppressed = suppressedSelectionRef.current;
            if (suppressed && suppressed.start === selection.start && suppressed.end === selection.end) {
                return;
            }
            suppressedSelectionRef.current = null;
            preservedManualSelectionRef.current = false;
            show(selection);
            return;
        }

        if (formatterManualOpen.value) {
            if (!preservedManualSelectionRef.current && selection) {
                saveRange(selection);
                setActiveTags(new Set());
            }
            formatterVisible.value = true;
            return;
        }

        suppressedSelectionRef.current = null;
        hide();
    }

    function scheduleSelectionCheck() {
        if (selectionRafRef.current !== null) {
            cancelAnimationFrame(selectionRafRef.current);
        }
        selectionRafRef.current = requestAnimationFrame(() => {
            selectionRafRef.current = null;
            checkSelection();
        });
    }

    function scheduleBlurHideCheck() {
        if (blurHideTimerRef.current) {
            clearTimeout(blurHideTimerRef.current);
        }
        blurHideTimerRef.current = setTimeout(() => {
            blurHideTimerRef.current = null;
            if (Date.now() < suppressHideUntilRef.current) return;

            const activeEl = document.activeElement;
            if (activeEl === editorRef.current) return;
            if (containerRef.current?.contains(activeEl as Node)) return;

            hide();
        }, 80);
    }

    function markFormatterInteraction() {
        // 在 iOS Safari 点击按钮的 touch -> click 间隙保护已选中的范围，避免失焦或瞬时收起导致格式化失败
        suppressHideUntilRef.current = Date.now() + 450;
        if (blurHideTimerRef.current) {
            clearTimeout(blurHideTimerRef.current);
            blurHideTimerRef.current = null;
        }
        captureLiveSelection();
    }

    function handleCancelledInteraction() {
        suppressHideUntilRef.current = 0;
        scheduleBlurHideCheck();
    }

    function handleToggleManualFormatter() {
        suppressHideUntilRef.current = 0;
        const editor = editorRef.current;
        const controller = inputControllerRef.current;
        if (!isEditorEditable(editor) || !controller) return;

        const domSelection = getRichInputSelection(editor);
        if (domSelection && domSelection.start !== domSelection.end) {
            // 若当前存在系统选区，先保存范围再折叠 DOM 光标以立即关掉系统 Cut/Copy 菜单，防止遮挡格式栏
            saveRange(domSelection, controller.getValue());
            preservedManualSelectionRef.current = true;
            setActiveTags(getWrappingFormatTags(controller.getValue(), domSelection));
            formatterManualOpen.value = true;
            formatterVisible.value = true;
            controller.focus();
            controller.setSelection(domSelection.end, domSelection.end);
            return;
        }

        if (formatterManualOpen.value) {
            formatterManualOpen.value = false;
            hide();
            controller.focus();
            return;
        }

        if (hideResetTimerRef.current) {
            clearTimeout(hideResetTimerRef.current);
            hideResetTimerRef.current = null;
        }

        controller.focus();
        const currentSelection = getRichInputSelection(editor) || controller.getSelection();
        saveRange(currentSelection, controller.getValue());
        preservedManualSelectionRef.current = false;
        setActiveTags(new Set());
        formatterManualOpen.value = true;
        formatterVisible.value = true;
    }

    function switchMode(isLinkMode: boolean) {
        suppressHideUntilRef.current = 0;
        if (isLinkMode) {
            const controller = inputControllerRef.current;
            const live = captureLiveSelection();
            const candidate =
                live ||
                getSavedRange() ||
                (formatterManualOpen.value ? controller?.getSelection() || null : null);

            if (!candidate) return;
            if (!formatterManualOpen.value && candidate.start === candidate.end) {
                return;
            }
            saveRange(candidate);

            // 同步加上 link-mode 类，确保 linkInputRef.focus() 在用户手势调用栈内即可生效（iOS Safari 必需）
            containerRef.current?.classList.add('link-mode');
            formatterLinkMode.value = true;
            linkInputRef.current?.focus();
        } else {
            containerRef.current?.classList.remove('link-mode');
            formatterLinkMode.value = false;
            restoreSelection();
        }
    }

    function applyBBCode(tag: FormatterBasicTag) {
        suppressHideUntilRef.current = 0;
        const controller = inputControllerRef.current;
        if (!controller) return;

        const activeSelection =
            captureLiveSelection() ||
            getSavedRange() ||
            (formatterManualOpen.value ? controller.getSelection() : null);

        if (activeSelection && activeSelection.start < activeSelection.end) {
            const result = toggleBBCodeTag(controller.getValue(), activeSelection, tag);
            if (!result) return;

            saveRange(result.selection, result.text);
            setActiveTags(getWrappingFormatTags(result.text, result.selection));

            if (!isInline) {
                suppressedSelectionRef.current = result.selection;
            }

            const domSelection = formatterManualOpen.value
                ? { start: result.selection.end, end: result.selection.end }
                : result.selection;

            if (formatterManualOpen.value) {
                preservedManualSelectionRef.current = true;
            }

            controller.setValue(result.text, {
                focus: true,
                selection: domSelection,
            });

            if (!isInline) {
                hide();
            }
            return;
        }

        if (!formatterManualOpen.value) return;

        const caret = activeSelection ? activeSelection.end : controller.getSelection().end;
        const result = insertEmptyBBCodeTag(controller.getValue(), caret, tag);
        if (!result) return;

        preservedManualSelectionRef.current = false;
        saveRange(result.selection, result.text);
        setActiveTags(new Set());
        controller.setValue(result.text, {
            focus: true,
            selection: result.selection,
        });
    }

    function applyLink() {
        suppressHideUntilRef.current = 0;
        const url = linkInputRef.current?.value.trim() || '';
        if (!url) {
            switchMode(false);
            return;
        }

        const controller = inputControllerRef.current;
        if (!controller) return;

        const activeSelection =
            getSavedRange() ||
            captureLiveSelection() ||
            (formatterManualOpen.value ? controller.getSelection() : null);
        const result = applyBBCodeLink(controller.getValue(), activeSelection, url, {
            collapseToEnd: isInline,
            allowEmptySelection: formatterManualOpen.value,
        });
        if (!result) {
            switchMode(false);
            return;
        }

        if (!isInline) {
            suppressedSelectionRef.current = result.selection;
        }
        containerRef.current?.classList.remove('link-mode');
        formatterLinkMode.value = false;

        controller.setValue(result.text, {
            focus: true,
            selection: result.selection,
        });

        hide();
        if (linkInputRef.current) {
            linkInputRef.current.value = '';
        }
    }

    useEffect(() => {
        activeToggleHandlerRef.current = handleToggleManualFormatter;
        activeInteractionGuardRef.current = markFormatterInteraction;
        return () => {
            if (activeToggleHandlerRef.current === handleToggleManualFormatter) {
                activeToggleHandlerRef.current = null;
            }
            if (activeInteractionGuardRef.current === markFormatterInteraction) {
                activeInteractionGuardRef.current = null;
            }
        };
    });

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;

        const handleEditorFocus = () => scheduleSelectionCheck();
        const handleEditorPointerDown = () => {
            preservedManualSelectionRef.current = false;
        };
        const handleEditorInput = () => {
            preservedManualSelectionRef.current = false;
            if (formatterManualOpen.value) {
                const selection = getRichInputSelection(editor);
                if (selection) {
                    saveRange(selection);
                    setActiveTags(new Set());
                }
            }
            scheduleSelectionCheck();
        };
        const handleEditorBlur = (e: FocusEvent) => {
            if (containerRef.current?.contains(e.relatedTarget as Node)) return;
            if (formatterLinkMode.value) return;
            scheduleBlurHideCheck();
        };
        const handleSelectionChange = () => scheduleSelectionCheck();

        editor.addEventListener('focus', handleEditorFocus);
        editor.addEventListener('pointerdown', handleEditorPointerDown);
        editor.addEventListener('touchstart', handleEditorPointerDown);
        editor.addEventListener('input', handleEditorInput);
        editor.addEventListener('blur', handleEditorBlur);
        document.addEventListener('selectionchange', handleSelectionChange);

        let removeFloatingListeners: (() => void) | undefined;
        if (!isInline) {
            const handleMouseDown = (e: MouseEvent) => {
                if (e.button === 0) mouseSelectingRef.current = true;
                suppressedSelectionRef.current = null;
                hide();
            };
            const handleMouseUp = () => {
                mouseSelectingRef.current = false;
                scheduleSelectionCheck();
            };
            const handleKeyUp = () => {
                suppressedSelectionRef.current = null;
                scheduleSelectionCheck();
            };
            const handleScroll = () => hide();
            const handleResize = () => hide();

            editor.addEventListener('mousedown', handleMouseDown);
            document.addEventListener('mouseup', handleMouseUp);
            editor.addEventListener('keyup', handleKeyUp);
            editor.addEventListener('scroll', handleScroll);
            window.addEventListener('resize', handleResize);

            removeFloatingListeners = () => {
                editor.removeEventListener('mousedown', handleMouseDown);
                document.removeEventListener('mouseup', handleMouseUp);
                editor.removeEventListener('keyup', handleKeyUp);
                editor.removeEventListener('scroll', handleScroll);
                window.removeEventListener('resize', handleResize);
            };
        }

        return () => {
            editor.removeEventListener('focus', handleEditorFocus);
            editor.removeEventListener('pointerdown', handleEditorPointerDown);
            editor.removeEventListener('touchstart', handleEditorPointerDown);
            editor.removeEventListener('input', handleEditorInput);
            editor.removeEventListener('blur', handleEditorBlur);
            document.removeEventListener('selectionchange', handleSelectionChange);
            removeFloatingListeners?.();
            clearPendingTimers();
            mouseSelectingRef.current = false;
            formatterVisible.value = false;
            formatterLinkMode.value = false;
            formatterManualOpen.value = false;
        };
    }, [editorRef, inputControllerRef, isInline]);

    // Handle link input keydown
    const handleLinkKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            applyLink();
        } else if (e.key === 'Escape') {
            switchMode(false);
            inputControllerRef.current?.focus();
        }
    };

    const preventButtonBlur = (e: MouseEvent) => {
        e.preventDefault();
    };

    const isVisible = formatterVisible.value;
    const isLinkMode = formatterLinkMode.value;
    const tabIndex = isVisible ? 0 : -1;
    const className = isInline
        ? `dollars-text-formatter-inline${isVisible ? ' visible' : ''}${isLinkMode ? ' link-mode' : ''}`
        : `dollars-text-formatter${isVisible ? ' visible' : ''}${isLinkMode ? ' link-mode' : ''}`;

    return (
        <div
            ref={containerRef}
            id={isInline ? undefined : 'dollars-text-formatter'}
            class={className}
            aria-hidden={!isVisible}
            onPointerDown={markFormatterInteraction}
            onTouchStart={markFormatterInteraction}
            onTouchCancel={handleCancelledInteraction}
            onPointerCancel={handleCancelledInteraction}
        >
            <div class="formatter-row main-buttons">
                <button
                    type="button"
                    class={`formatter-btn${activeTags.has('mask') ? ' active' : ''}`}
                    title="防剧透 (Mask)"
                    aria-pressed={activeTags.has('mask')}
                    tabIndex={tabIndex}
                    onMouseDown={preventButtonBlur}
                    onClick={() => applyBBCode('mask')}
                    dangerouslySetInnerHTML={{ __html: iconSpoiler }}
                />
                <div class="formatter-divider" />
                {BASIC_FORMAT_BUTTONS.map(([tag, title, icon]) => (
                    <button
                        key={tag}
                        type="button"
                        class={`formatter-btn${activeTags.has(tag) ? ' active' : ''}`}
                        title={title}
                        aria-pressed={activeTags.has(tag)}
                        tabIndex={tabIndex}
                        onMouseDown={preventButtonBlur}
                        onClick={() => applyBBCode(tag)}
                        dangerouslySetInnerHTML={{ __html: icon }}
                    />
                ))}
                <div class="formatter-divider" />
                <button
                    type="button"
                    class="formatter-btn"
                    title="添加链接"
                    tabIndex={tabIndex}
                    onMouseDown={preventButtonBlur}
                    onClick={() => switchMode(true)}
                    dangerouslySetInnerHTML={{ __html: iconLink }}
                />
            </div>
            <div class="formatter-row formatter-link-input-wrapper">
                <button
                    type="button"
                    class="formatter-btn"
                    title="返回"
                    tabIndex={tabIndex}
                    onMouseDown={preventButtonBlur}
                    onClick={() => switchMode(false)}
                    dangerouslySetInnerHTML={{ __html: iconBack }}
                />
                <div class="formatter-divider" />
                <input
                    ref={linkInputRef}
                    type="url"
                    inputMode="url"
                    class="formatter-link-input"
                    placeholder="输入链接 URL..."
                    autoComplete="off"
                    tabIndex={isVisible && isLinkMode ? 0 : -1}
                    onKeyDown={handleLinkKeyDown}
                    onBlur={scheduleBlurHideCheck}
                />
                <div class="formatter-divider" />
                <button
                    type="button"
                    class="formatter-btn"
                    title="确认"
                    tabIndex={tabIndex}
                    onMouseDown={preventButtonBlur}
                    onClick={applyLink}
                    dangerouslySetInnerHTML={{ __html: iconCheck }}
                />
            </div>
        </div>
    );
}
