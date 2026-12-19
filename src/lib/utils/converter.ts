import type { Params, ToObjectId } from "../types.js";


export const isNotOk = (val: unknown): boolean => {
    return typeof val === 'undefined' || val === null || (Array.isArray(val) && !val.length);
};
export type Converter = 'number' | 'float' | 'boolean' | 'objectId' | 'timestamp' | 'date' | 'string' | 'array' | 'int' | 'integer';
export const createConverter = (options: Params, toObjectId?: ToObjectId) => {

    const toInteger = (key: string, val: unknown) => {

        if (Array.isArray(val)) {
            options[key] = val.map(i => parseInt(i, 10));
        } else {
            options[key] = parseInt(`${val}`, 10);
        }
    };
    const toString = (key: string, val: unknown) => {
        if (Array.isArray(val)) {
            options[key] = val.map(i => `${i}`);
        } else {
            options[key] = `${val}`;
        }
    };
    const toDateTime = (key: string, val: unknown) => {
        if (Array.isArray(val)) {
            options[key] = val.map(i => new Date(i));
        } else {
            options[key] = new Date(val as string | number | Date);
        }
    };
    const converters: Params<(key: string, val: unknown) => void> = {
        number(key: string, val: unknown) {
            if (Array.isArray(val)) {
                options[key] = val.map(i => Number(i));
            } else {
                options[key] = Number(val);
            }
        },
        float(key: string, val: unknown) {
            if (Array.isArray(val)) {
                options[key] = val.map(i => Number(i));
            } else {
                options[key] = Number(val);
            }
        },
        boolean(key: string, val: unknown) {
            if (Array.isArray(val)) {
                options[key] = val.map((i: unknown) => `${i}`.toLowerCase().trim() === "true" ? true : false);
            } else {
                options[key] = `${val}`.toLowerCase().trim() === "true" ? true : false;
            }
        },
        objectId(key: string, val: unknown) {
            if (Array.isArray(val)) {
                options[key] = val.map(i => toObjectId!(i));
            } else {
                options[key] = toObjectId!(val);
            }
        },
        timestamp(key: string, val: unknown) {
            toDateTime(key, val);
        },
        date(key: string, val: unknown) {
            toDateTime(key, val);
        },
        array(key: string, val: unknown) {
            if (Array.isArray(val)) {
                options[key] = val;
            } else {
                options[key] = [val];
            }
        },
        string(key: string, val: unknown) {
            toString(key, val);
        },
        int(key: string, val: unknown) {
            toInteger(key, val);
        },
        integer(key: string, val: unknown) {
            toInteger(key, val);
        },
    };

    return (converter: Converter, key: string, val: unknown) => {
        if (converter in converters && !isNotOk(val)) {
            converters[converter](key, val);
        }
    };
};
