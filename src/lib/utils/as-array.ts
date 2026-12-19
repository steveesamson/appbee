
export const asArray = <T>(input: T | T[]): T[] => {
    if (!input) return [];
    return Array.isArray(input) ? input : [input];
};

