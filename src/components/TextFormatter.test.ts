// @vitest-environment jsdom
import { h, render, createRef } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    createFormatTextMenuItem,
    TextFormatter,
    TextFormatterToggleButton,
    formatterLinkMode,
    formatterManualOpen,
    formatterVisible,
    useComposerLayout,
} from './TextFormatter';
import { AttachMenu } from './AttachMenu';
import { useRichInput } from '@/hooks/useRichInput';
import { settings } from '@/stores/user';
import { setRichInputSelection, type RichInputController } from '@/utils/richInput';

function flushFrames() {
    return new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
            requestAnimationFrame(() => resolve());
        });
    });
}

function flushTimers(ms = 100) {
    return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function setPlatform(options: { userAgent: string; maxTouchPoints: number; coarsePointer: boolean }) {
    Object.defineProperty(navigator, 'userAgent', {
        value: options.userAgent,
        configurable: true,
    });
    Object.defineProperty(navigator, 'maxTouchPoints', {
        value: options.maxTouchPoints,
        configurable: true,
    });
    Object.defineProperty(window, 'matchMedia', {
        value: vi.fn().mockImplementation((query: string) => ({
            matches: query.includes('coarse') ? options.coarsePointer : false,
            media: query,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
        })),
        configurable: true,
    });
}

function Harness({ onReady }: {
    onReady: (api: {
        editor: HTMLDivElement;
        controller: RichInputController;
    }) => void;
}) {
    const editorRef = createRef<HTMLDivElement>();
    const proxyRef = createRef<HTMLTextAreaElement>();
    const controllerRef = { current: null as RichInputController | null };

    const { isTwoRowComposer } = useComposerLayout();
    const { handleInput, handleCompositionStart, handleCompositionEnd } = useRichInput({
        editorRef,
        proxyRef,
        controllerRef,
        maxHeight: 150,
    });

    const captureReady = () => {
        if (editorRef.current && controllerRef.current) {
            onReady({ editor: editorRef.current, controller: controllerRef.current });
        }
    };

    return h('div', { class: `chat-input-area${isTwoRowComposer ? ' has-inline-formatter' : ''}`, ref: captureReady }, [
        h(TextFormatter, { editorRef, inputControllerRef: controllerRef }),
        h('div', { class: 'input-wrapper' }, [
            h('div', {
                ref: editorRef,
                class: 'chat-textarea chat-rich-editor',
                contentEditable: true,
                tabIndex: 0,
                onInput: handleInput,
                onCompositionStart: handleCompositionStart,
                onCompositionEnd: handleCompositionEnd,
            }),
            h('textarea', { ref: proxyRef, class: 'chat-textarea-proxy' }),
            h('div', { class: 'input-actions' }, [
                h(TextFormatterToggleButton, { disabled: false }),
            ]),
        ]),
    ]);
}

describe('TextFormatter', () => {
    let mountNode: HTMLDivElement;

    beforeEach(() => {
        mountNode = document.createElement('div');
        document.body.appendChild(mountNode);
        settings.value = { ...settings.peek(), inputLayout: 'auto' };
        formatterVisible.value = false;
        formatterLinkMode.value = false;
        formatterManualOpen.value = false;
    });

    afterEach(() => {
        render(null, mountNode);
        mountNode.remove();
        document.getElementById('dollars-text-formatter-portal')?.remove();
        settings.value = { ...settings.peek(), inputLayout: 'auto' };
        vi.restoreAllMocks();
    });

    async function setupHarness(): Promise<{ editor: HTMLDivElement; controller: RichInputController }> {
        const ref: { current: { editor: HTMLDivElement; controller: RichInputController } | null } = {
            current: null,
        };
        render(h(Harness, { onReady: (api) => { ref.current = api; } }), mountNode);
        await flushFrames();
        if (!ref.current) throw new Error('Harness failed to mount');
        return ref.current;
    }

    it('renders inline inside .chat-input-area on iOS Safari, survives touch selection loss, and toggles stacked BBCode', async () => {
        setPlatform({
            userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
            maxTouchPoints: 5,
            coarsePointer: true,
        });

        const { editor, controller } = await setupHarness();
        expect(document.getElementById('dollars-text-formatter-portal')).toBeNull();

        const inlineBar = mountNode.querySelector('.dollars-text-formatter-inline') as HTMLDivElement;
        const inputWrapper = mountNode.querySelector('.input-wrapper') as HTMLDivElement;
        expect(inlineBar).not.toBeNull();
        // 内联格式条应位于 .input-wrapper 上方，避免被 iOS 向下弹出的系统菜单遮挡
        expect(inlineBar.nextElementSibling).toBe(inputWrapper);
        expect(inlineBar.classList.contains('visible')).toBe(false);

        controller.setValue('你好世界', { focus: true, selection: { start: 0, end: 2 } });
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();

        expect(inlineBar.classList.contains('visible')).toBe(true);
        expect(inlineBar.getAttribute('aria-hidden')).toBe('false');

        const underlineBtn = inlineBar.querySelector('button[title="下划线"]') as HTMLButtonElement;
        const boldBtn = inlineBar.querySelector('button[title="加粗"]') as HTMLButtonElement;

        // 模拟 iOS Safari 点击按钮时 touchstart 后选区短暂折叠并失焦的场景
        inlineBar.dispatchEvent(new Event('touchstart', { bubbles: true }));
        window.getSelection()?.removeAllRanges();
        editor.dispatchEvent(new FocusEvent('blur'));
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();

        expect(inlineBar.classList.contains('visible')).toBe(true);

        underlineBtn.click();
        await flushFrames();

        expect(controller.getValue()).toBe('[u]你好[/u]世界');
        expect(controller.getSelection()).toEqual({ start: 3, end: 5 });
        expect(underlineBtn.classList.contains('active')).toBe(true);
        expect(inlineBar.classList.contains('visible')).toBe(true);

        // 在选区保持高亮时继续叠加加粗
        boldBtn.click();
        await flushFrames();

        expect(controller.getValue()).toBe('[u][b]你好[/b][/u]世界');
        expect(underlineBtn.classList.contains('active')).toBe(true);
        expect(boldBtn.classList.contains('active')).toBe(true);

        // 再次点击下划线取消 [u] 标签
        underlineBtn.click();
        await flushFrames();

        expect(controller.getValue()).toBe('[b]你好[/b]世界');
        expect(underlineBtn.classList.contains('active')).toBe(false);
        expect(boldBtn.classList.contains('active')).toBe(true);

        // 模拟软键盘弹出导致的 resize，内联栏不应被误关
        window.dispatchEvent(new Event('resize'));
        await flushFrames();
        expect(inlineBar.classList.contains('visible')).toBe(true);

        // 光标折叠后自动收起
        setRichInputSelection(editor, 11, 11);
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();
        expect(inlineBar.classList.contains('visible')).toBe(false);
    });

    it('handles inline link mode back and submit flow while keeping saved selection', async () => {
        setPlatform({
            userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
            maxTouchPoints: 5,
            coarsePointer: true,
        });

        const { editor, controller } = await setupHarness();
        const inlineBar = mountNode.querySelector('.dollars-text-formatter-inline') as HTMLDivElement;

        controller.setValue('点这里打开', { focus: true, selection: { start: 1, end: 3 } });
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();

        const linkBtn = inlineBar.querySelector('button[title="添加链接"]') as HTMLButtonElement;
        const backBtn = inlineBar.querySelector('button[title="返回"]') as HTMLButtonElement;
        const linkInput = inlineBar.querySelector('.formatter-link-input') as HTMLInputElement;
        const confirmBtn = inlineBar.querySelector('button[title="确认"]') as HTMLButtonElement;

        linkBtn.click();
        await flushFrames();
        expect(inlineBar.classList.contains('link-mode')).toBe(true);
        expect(document.activeElement).toBe(linkInput);

        backBtn.click();
        await flushFrames();
        expect(inlineBar.classList.contains('link-mode')).toBe(false);
        expect(document.activeElement).toBe(editor);
        expect(controller.getSelection()).toEqual({ start: 1, end: 3 });

        linkBtn.click();
        await flushFrames();
        linkInput.value = 'https://bgm.tv';
        confirmBtn.click();
        await flushFrames();
        await flushTimers(220);

        expect(controller.getValue()).toBe('点[url=https://bgm.tv]这里[/url]打开');
        expect(controller.getSelection()).toEqual({ start: 29, end: 29 });
        expect(inlineBar.classList.contains('visible')).toBe(false);
        expect(inlineBar.classList.contains('link-mode')).toBe(false);
    });

    it('uses Aa button to dismiss iOS selection menu while preserving saved range, and supports empty-caret BBCode insertion', async () => {
        setPlatform({
            userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
            maxTouchPoints: 5,
            coarsePointer: true,
        });

        const { controller } = await setupHarness();
        const inlineBar = mountNode.querySelector('.dollars-text-formatter-inline') as HTMLDivElement;
        const toggleBtn = mountNode.querySelector('.dollars-format-toggle-btn') as HTMLButtonElement;
        expect(toggleBtn).not.toBeNull();

        // 1) 选中文本后点击 Aa：折叠 DOM 选区以收起系统 Cut/Copy 菜单，同时保留原选区并允许叠加格式
        controller.setValue('Test', { focus: true, selection: { start: 0, end: 4 } });
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();

        toggleBtn.click();
        await flushFrames();

        expect(inlineBar.classList.contains('visible')).toBe(true);
        expect(toggleBtn.classList.contains('active')).toBe(true);
        expect(controller.getSelection()).toEqual({ start: 4, end: 4 });

        const underlineBtn = inlineBar.querySelector('button[title="下划线"]') as HTMLButtonElement;
        const boldBtn = inlineBar.querySelector('button[title="加粗"]') as HTMLButtonElement;

        underlineBtn.click();
        await flushFrames();
        expect(controller.getValue()).toBe('[u]Test[/u]');
        expect(controller.getSelection()).toEqual({ start: 7, end: 7 });

        boldBtn.click();
        await flushFrames();
        expect(controller.getValue()).toBe('[u][b]Test[/b][/u]');

        // 再次点击 Aa 收起工具栏
        toggleBtn.click();
        await flushFrames();
        expect(inlineBar.classList.contains('visible')).toBe(false);

        // 2) 未选中文本时点击 Aa 展开，并可在光标处插入空标签
        controller.setValue('hello ', { focus: true, selection: { start: 6, end: 6 } });
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();
        expect(inlineBar.classList.contains('visible')).toBe(false);

        toggleBtn.click();
        await flushFrames();
        expect(inlineBar.classList.contains('visible')).toBe(true);

        underlineBtn.click();
        await flushFrames();
        expect(controller.getValue()).toBe('hello [u][/u]');
        expect(controller.getSelection()).toEqual({ start: 9, end: 9 });
    });

    it('drops the preserved Aa range after the composer is cleared programmatically (e.g. after send)', async () => {
        setPlatform({
            userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
            maxTouchPoints: 5,
            coarsePointer: true,
        });

        const { controller } = await setupHarness();
        const inlineBar = mountNode.querySelector('.dollars-text-formatter-inline') as HTMLDivElement;
        const toggleBtn = mountNode.querySelector('.dollars-format-toggle-btn') as HTMLButtonElement;
        const boldBtn = inlineBar.querySelector('button[title="加粗"]') as HTMLButtonElement;
        const italicBtn = inlineBar.querySelector('button[title="斜体"]') as HTMLButtonElement;

        controller.setValue('hello abc', { focus: true, selection: { start: 6, end: 9 } });
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();
        toggleBtn.click();
        await flushFrames();
        boldBtn.click();
        await flushFrames();
        expect(controller.getValue()).toBe('hello [b]abc[/b]');

        // 发送后清空输入框：setValue 不触发 input 事件，格式栏仍保持打开
        controller.setValue('', { focus: true });
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();
        expect(inlineBar.classList.contains('visible')).toBe(true);

        italicBtn.click();
        await flushFrames();
        expect(controller.getValue()).toBe('[i][/i]');
        expect(controller.getSelection()).toEqual({ start: 3, end: 3 });

        // 程序改写为同长度的其他内容后，旧选区也不能再套到新文本上
        controller.setValue('zzzzzzzzzzzzzzzz', { focus: true });
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();
        boldBtn.click();
        await flushFrames();
        expect(controller.getValue()).toBe('zzzzzzzzzzzzzzzz[b][/b]');
    });

    it('does not pop the desktop floating bubble while a mouse drag selection is in progress', async () => {
        setPlatform({
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            maxTouchPoints: 0,
            coarsePointer: false,
        });

        const { editor, controller } = await setupHarness();
        const floatingBar = document.getElementById('dollars-text-formatter') as HTMLDivElement;

        editor.dispatchEvent(new MouseEvent('mousedown', { button: 0, bubbles: true }));
        controller.setValue('hello world', { focus: true, selection: { start: 0, end: 3 } });
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();
        expect(floatingBar.classList.contains('visible')).toBe(false);

        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
        await flushFrames();
        expect(floatingBar.classList.contains('visible')).toBe(true);
    });

    it('keeps floating portal behavior on desktop devices and hides Aa button', async () => {
        setPlatform({
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            maxTouchPoints: 0,
            coarsePointer: false,
        });

        const { editor, controller } = await setupHarness();
        expect(mountNode.querySelector('.dollars-text-formatter-inline')).toBeNull();
        expect(mountNode.querySelector('.dollars-format-toggle-btn')).toBeNull();

        const floatingBar = document.getElementById('dollars-text-formatter') as HTMLDivElement;
        expect(floatingBar).not.toBeNull();

        controller.setValue('hello world', { focus: true, selection: { start: 0, end: 5 } });
        document.dispatchEvent(new Event('mouseup'));
        await flushFrames();
        expect(floatingBar.classList.contains('visible')).toBe(true);

        const boldBtn = floatingBar.querySelector('button[title="加粗"]') as HTMLButtonElement;
        boldBtn.click();
        await flushFrames();

        expect(controller.getValue()).toBe('[b]hello[/b] world');
        expect(floatingBar.classList.contains('visible')).toBe(false);

        // 桌面端窗口 resize 仍会自动隐藏悬浮条
        controller.setValue('hello world', { focus: true, selection: { start: 0, end: 5 } });
        editor.dispatchEvent(new MouseEvent('keyup'));
        await flushFrames();
        expect(floatingBar.classList.contains('visible')).toBe(true);

        window.dispatchEvent(new Event('resize'));
        await flushFrames();
        expect(floatingBar.classList.contains('visible')).toBe(false);
    });

    it('supports classic single-row mode on mobile while preserving inline BBCode selection and attach menu entry', async () => {
        setPlatform({
            userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15',
            maxTouchPoints: 5,
            coarsePointer: true,
        });
        settings.value = { ...settings.peek(), inputLayout: 'single' };

        const { controller } = await setupHarness();
        const chatInputArea = mountNode.querySelector('.chat-input-area') as HTMLDivElement;
        const inlineBar = mountNode.querySelector('.dollars-text-formatter-inline') as HTMLDivElement;

        expect(chatInputArea.classList.contains('has-inline-formatter')).toBe(false);
        expect(mountNode.querySelector('.dollars-format-toggle-btn')).toBeNull();
        expect(inlineBar).not.toBeNull();

        // 移动端单行模式下，选中文本仍走顶部内联格式条
        controller.setValue('Mobile Single', { focus: true, selection: { start: 0, end: 6 } });
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();
        expect(inlineBar.classList.contains('visible')).toBe(true);

        // 通过附件二级菜单中的“文本格式”项同样可以手动触发格式栏
        controller.setValue('Plain ', { focus: true, selection: { start: 6, end: 6 } });
        document.dispatchEvent(new Event('selectionchange'));
        await flushFrames();
        expect(inlineBar.classList.contains('visible')).toBe(false);

        const menuRoot = document.createElement('div');
        document.body.appendChild(menuRoot);
        const onSelect = vi.fn();
        render(
            h(AttachMenu, {
                isClosing: false,
                menuRef: createRef<HTMLDivElement>(),
                position: { left: 10, bottom: 20 },
                items: [createFormatTextMenuItem({ onSelect })],
            }),
            menuRoot
        );
        await flushFrames();

        const formatMenuBtn = document.body.querySelector('.dollars-attach-menu button[role="menuitem"]') as HTMLButtonElement;
        expect(formatMenuBtn).not.toBeNull();
        expect(formatMenuBtn.textContent).toContain('文本格式');
        formatMenuBtn.click();
        await flushFrames();

        expect(onSelect).toHaveBeenCalledTimes(1);
        expect(inlineBar.classList.contains('visible')).toBe(true);

        render(null, menuRoot);
        menuRoot.remove();

        // 动态切换回 double，应立即展示双行类与 Aa 按钮
        settings.value = { ...settings.peek(), inputLayout: 'double' };
        await flushFrames();
        expect(chatInputArea.classList.contains('has-inline-formatter')).toBe(true);
        expect(mountNode.querySelector('.dollars-format-toggle-btn')).not.toBeNull();
    });

    it('forces two-row inline toolbar and Aa button on desktop when inputLayout is double', async () => {
        setPlatform({
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            maxTouchPoints: 0,
            coarsePointer: false,
        });
        settings.value = { ...settings.peek(), inputLayout: 'double' };

        const { controller } = await setupHarness();
        const chatInputArea = mountNode.querySelector('.chat-input-area') as HTMLDivElement;
        const inlineBar = mountNode.querySelector('.dollars-text-formatter-inline') as HTMLDivElement;
        const toggleBtn = mountNode.querySelector('.dollars-format-toggle-btn') as HTMLButtonElement;

        expect(chatInputArea.classList.contains('has-inline-formatter')).toBe(true);
        expect(inlineBar).not.toBeNull();
        expect(toggleBtn).not.toBeNull();
        expect(document.getElementById('dollars-text-formatter')).toBeNull();

        controller.setValue('Desktop', { focus: true, selection: { start: 7, end: 7 } });
        toggleBtn.click();
        await flushFrames();
        expect(inlineBar.classList.contains('visible')).toBe(true);

        const boldBtn = inlineBar.querySelector('button[title="加粗"]') as HTMLButtonElement;
        boldBtn.click();
        await flushFrames();
        expect(controller.getValue()).toBe('Desktop[b][/b]');

        // 切回 auto 后桌面端恢复悬浮工具栏并隐藏 Aa
        settings.value = { ...settings.peek(), inputLayout: 'auto' };
        await flushFrames();
        expect(chatInputArea.classList.contains('has-inline-formatter')).toBe(false);
        expect(mountNode.querySelector('.dollars-format-toggle-btn')).toBeNull();
        expect(mountNode.querySelector('.dollars-text-formatter-inline')).toBeNull();
        expect(document.getElementById('dollars-text-formatter')).not.toBeNull();
    });
});
