"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { Drawer, DrawerClose, DrawerContent, DrawerTitle, DrawerTrigger } from "@/components/ui/drawer";
import { TodoAddRow } from "./TodoAddRow";

type TodoAddDrawerProps = Pick<React.ComponentProps<typeof TodoAddRow>, "existingCategories" | "onAdd"> & {
    dragging: boolean;
    triggerRef: React.RefObject<HTMLButtonElement>;
};

export function TodoAddDrawer({ dragging, triggerRef, existingCategories, onAdd }: TodoAddDrawerProps) {
    const [open, setOpen] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [viewport, setViewport] = useState({ inset: 0, height: 0 });
    const inputRef = useRef<HTMLInputElement>(null);
    const contentRef = useRef<HTMLDivElement>(null);
    const overlayRef = useRef<HTMLDivElement>(null);

    useLayoutEffect(() => {
        if (!open) return;
        const visualViewport = window.visualViewport;
        if (!visualViewport) return;

        const update = () => {
            setViewport({
                inset: Math.max(0, window.innerHeight - visualViewport.height - visualViewport.offsetTop),
                height: visualViewport.height,
            });
        };
        update();
        visualViewport.addEventListener("resize", update);
        visualViewport.addEventListener("scroll", update);
        window.addEventListener("resize", update);
        return () => {
            visualViewport.removeEventListener("resize", update);
            visualViewport.removeEventListener("scroll", update);
            window.removeEventListener("resize", update);
        };
    }, [open]);

    const handleOpenChange = (next: boolean) => {
        if (!next && dirty && !window.confirm("捨棄這筆新增？")) {
            // Vaul asks after a dismissal swipe. Restore its inline drag styles when declined.
            if (contentRef.current?.style.transform) {
                contentRef.current.style.removeProperty("transform");
                contentRef.current.style.removeProperty("transition");
                overlayRef.current?.style.removeProperty("opacity");
                overlayRef.current?.style.removeProperty("transition");
            }
            return;
        }
        setDirty(false);
        setOpen(next);
    };

    return (
        <Drawer open={open} onOpenChange={handleOpenChange} repositionInputs={false}>
            <DrawerTrigger asChild>
                <button
                    ref={triggerRef}
                    type="button"
                    hidden={open || dragging}
                    aria-label="新增待辦"
                    className="fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] z-20 grid size-14 place-items-center rounded-full bg-primary text-primary-foreground shadow-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&[hidden]]:hidden"
                >
                    <Plus aria-hidden="true" className="size-6" />
                </button>
            </DrawerTrigger>
            <DrawerContent
                data-slot="todo-add-drawer"
                contentRef={contentRef}
                overlayRef={overlayRef}
                aria-describedby={undefined}
                className="mx-auto w-full max-w-2xl bg-surface text-text-main"
                style={{
                    bottom: viewport.inset,
                    maxHeight: viewport.height ? `${viewport.height * 0.9}px` : "80dvh",
                    paddingBottom: viewport.inset > 0 ? "0.5rem" : "max(0.5rem, env(safe-area-inset-bottom))",
                }}
                onEscapeKeyDown={(event) => {
                    if (event.isComposing || event.keyCode === 229) event.preventDefault();
                }}
                onKeyDown={(event) => {
                    // A newer toast can own Radix's Escape layer while focus is still in the sheet.
                    if (
                        event.key === "Escape" && !event.defaultPrevented &&
                        !event.nativeEvent.isComposing && event.keyCode !== 229
                    ) {
                        event.preventDefault();
                        handleOpenChange(false);
                    }
                }}
                onOpenAutoFocus={(event) => {
                    event.preventDefault();
                    inputRef.current?.focus({ preventScroll: true });
                }}
                onCloseAutoFocus={(event) => {
                    event.preventDefault();
                    triggerRef.current?.focus({ preventScroll: true });
                }}
            >
                <div className="flex shrink-0 items-center justify-between px-4">
                    <DrawerTitle>新增待辦</DrawerTitle>
                    <DrawerClose asChild>
                        <button type="button" aria-label="關閉新增待辦" className="grid size-11 place-items-center rounded-lg focus-visible:outline-2 focus-visible:outline-primary">
                            <X aria-hidden="true" className="size-5" />
                        </button>
                    </DrawerClose>
                </div>
                <TodoAddRow
                    existingCategories={existingCategories}
                    inputRef={inputRef}
                    onAdd={onAdd}
                    onDraftChange={setDirty}
                />
            </DrawerContent>
        </Drawer>
    );
}
