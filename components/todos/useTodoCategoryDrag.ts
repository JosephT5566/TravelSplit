"use client";

import {
    pointerWithin,
    PointerSensor,
    TouchSensor,
    useDndContext,
    MeasuringStrategy,
    useSensor,
    useSensors,
    type DragEndEvent,
    type DragStartEvent,
} from "@dnd-kit/core";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

const measuring = { droppable: { strategy: MeasuringStrategy.Always } };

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

    return {
        sensors,
        collisionDetection: pointerWithin,
        measuring,
        onDragStart({ active }: DragStartEvent) {
            if (typeof active.id !== "string") return;
            onStart?.(active.id);
            navigator.vibrate?.(20);
        },
        onDragCancel: onFinish,
        onDragEnd({ active, over }: DragEndEvent) {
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
