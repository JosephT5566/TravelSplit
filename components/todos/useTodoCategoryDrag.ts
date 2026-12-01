"use client";

import {
    pointerWithin,
    PointerSensor,
    TouchSensor,
    useDndContext,
    MeasuringStrategy,
    useSensor,
    useSensors,
    type CollisionDetection,
    type DragEndEvent,
    type DragStartEvent,
    type Modifier,
} from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useRef } from "react";

const measuring = { droppable: { strategy: MeasuringStrategy.Always } };

/** Shift a pointer into the post-collapse coordinate space (header jumped up by offsetY). */
export function offsetPointerForCollapse(
    pointer: { x: number; y: number } | null,
    offsetY: number,
) {
    return pointer && offsetY ? { x: pointer.x, y: pointer.y - offsetY } : pointer;
}

export function createCollapseOffsetModifier(offsetY: { current: number }): Modifier {
    return ({ transform }) => ({ ...transform, y: transform.y + offsetY.current });
}

// A touch also fires pointerdown. Leave it to the long-press sensor.
class NonTouchPointerSensor extends PointerSensor {
    static activators = PointerSensor.activators.map((activator) => ({
        ...activator,
        handler: (...args: Parameters<typeof activator.handler>) =>
            args[0].nativeEvent.pointerType !== "touch" && activator.handler(...args),
    }));
}

export function useTodoCategoryDrag(
    onMove: (from: string, to: string) => void,
    onStart?: (category: string) => void,
    onFinish?: () => void,
) {
    const sensors = useSensors(
        useSensor(NonTouchPointerSensor, { activationConstraint: { distance: 8 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    );
    const collapseOffsetY = useRef(0);
    const collisionDetection: CollisionDetection = (args) =>
        pointerWithin({
            ...args,
            pointerCoordinates: offsetPointerForCollapse(args.pointerCoordinates, collapseOffsetY.current),
        });

    return {
        sensors,
        collisionDetection,
        measuring,
        modifiers: [createCollapseOffsetModifier(collapseOffsetY)],
        collapseOffsetY,
        onDragStart({ active }: DragStartEvent) {
            if (typeof active.id !== "string") return;
            onStart?.(active.id);
            try {
                navigator.vibrate?.(20);
            } catch {
                // Some browsers throw when vibration is unavailable.
            }
        },
        onDragCancel: () => {
            collapseOffsetY.current = 0;
            onFinish?.();
        },
        onDragEnd({ active, over }: DragEndEvent) {
            collapseOffsetY.current = 0;
            onFinish?.();
            if (typeof active.id === "string" && typeof over?.id === "string" && active.id !== over.id) {
                onMove(active.id, over.id);
            }
        },
    };
}

export function useTodoCategoryDragGroup(category: string, disabled: boolean) {
    const { active } = useDndContext();
    const {
        listeners, setNodeRef, setActivatorNodeRef, isDragging, isOver, transform, transition,
    } = useSortable({ id: category, disabled: { draggable: disabled, droppable: disabled } });

    return {
        listeners,
        setGroupRef: setNodeRef,
        setHandleRef: setActivatorNodeRef,
        isDragging,
        isDropTarget: isOver && !isDragging,
        dragInProgress: Boolean(active),
        style: { transform: CSS.Translate.toString(transform), transition },
    };
}
