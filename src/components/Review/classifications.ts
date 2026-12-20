import type { MoveClassifications } from "../../lib/services/types";

export const classificationRows: { key: MoveClassifications | null; name: string; color: string }[] = [
    { key: null, name: "Inhumane", color: "text-(--brilliant)" },
    { key: "exceptional", name: "Exceptional", color: "text-(--accent-blue)" },
    { key: "best", name: "Best", color: "text-(--success)" },
    { key: "precise", name: "Precise", color: "text-teal-500" },
    { key: "imprecise", name: "Imprecise", color: "text-(--warning)" },
    { key: "incorrect", name: "Incorrect", color: "text-orange-500" },
    { key: "throw", name: "Throw", color: "text-(--danger)" },
];
