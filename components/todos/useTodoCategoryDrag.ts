"use client";

import {
    pointerWithin,
    PointerSensor,
    TouchSensor,
    useDndContext,
    useDraggable,
    useDroppable,
    useSensor,
    useSensors,
    type DragEndEvent,
} from "@dnd-kit/core";
import { useCombinedRefs } from "@dnd-kit/utilities";

// A touch also fires pointerdown. Leave it to the long-press sensor.
class NonTouchPointerSensor extends PointerSensor {
    static activators = PointerSensor.activators.map((activator) => ({
        ...activator,
        handler: (...args: Parameters<typeof activator.handler>) =>
            args[0].nativeEvent.pointerType !== "touch" && activator.handler(...args),
    }));
}

export function useTodoCategoryDrag(onMove: (from: string, to: string) => void) {
    const sensors = useSensors(
        useSensor(NonTouchPointerSensor, { activationConstraint: { distance: 8 } }),
        useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    );

    return {
        sensors,
        collisionDetection: pointerWithin,
        onDragEnd({ active, over }: DragEndEvent) {
            if (typeof active.id === "string" && typeof over?.id === "string" && active.id !== over.id) {
                onMove(active.id, over.id);
            }
        },
    };
}

export function useTodoCategoryDragGroup(category: string, disabled: boolean) {
    const { active } = useDndContext();
    const { listeners, setNodeRef: setDraggableRef, setActivatorNodeRef, isDragging } = useDraggable({
        id: category,
        disabled,
    });
    const { setNodeRef: setDroppableRef, isOver } = useDroppable({ id: category, disabled });

    return {
        listeners,
        setGroupRef: useCombinedRefs(setDraggableRef, setDroppableRef),
        setHandleRef: setActivatorNodeRef,
        isDragging,
        isDropTarget: isOver && !isDragging,
        dragInProgress: Boolean(active),
    };
}
