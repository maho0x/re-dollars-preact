import type { RefObject } from 'preact';
import { FloatingPortal } from './FloatingPortal';

export type AttachMenuItem = {
    icon: string;
    label: string;
    disabled?: boolean;
    active?: boolean;
    onPointerDown?: () => void;
    onTouchStart?: () => void;
    onClick: () => void;
};

export function InlineAttachButtons({ items }: { items: AttachMenuItem[] }) {
    return (
        <>
            {items.map(item => (
                <button
                    key={item.label}
                    type="button"
                    class={`action-btn dollars-inline-action-btn${item.active ? ' is-recording' : ''}`}
                    title={item.label}
                    aria-pressed={item.active}
                    disabled={item.disabled}
                    onClick={item.onClick}
                    dangerouslySetInnerHTML={{ __html: item.icon }}
                />
            ))}
        </>
    );
}

export function AttachMenu({
    isClosing,
    items,
    menuRef,
    position,
}: {
    isClosing: boolean;
    items: AttachMenuItem[];
    menuRef: RefObject<HTMLDivElement>;
    position: { left: number; bottom: number };
}) {
    return (
        <FloatingPortal>
            <div
                ref={menuRef}
                class={`dollars-attach-menu context-menu-items ${isClosing ? 'closing' : ''}`}
                role="menu"
                style={{
                    left: `${position.left}px`,
                    bottom: `${position.bottom}px`,
                }}
            >
                {items.map(item => (
                    <button
                        key={item.label}
                        type="button"
                        role="menuitem"
                        disabled={item.disabled}
                        onPointerDown={item.onPointerDown}
                        onTouchStart={item.onTouchStart}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={item.onClick}
                    >
                        <span class="context-icon" aria-hidden="true" dangerouslySetInnerHTML={{ __html: item.icon }} />
                        <span>{item.label}</span>
                    </button>
                ))}
            </div>
        </FloatingPortal>
    );
}
