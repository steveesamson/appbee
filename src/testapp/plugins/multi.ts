/* eslint-disable @typescript-eslint/no-unused-vars */
declare global {
    interface Plugins {
        listFolders: (folderName: string) => string;
        listFiles: (fileName: string) => string;
    }
}
export const listFolders = (folderName: string): string => 'listFolders';

export const listFiles = (fileName?: string): string => 'listFiles';

class Storage {
    public static getInstance(){
        return new Storage();
    }
    store(_data: unknown) {}
    eject(_data: unknown) {}
}

export const storage = (): Storage =>{
    return Storage.getInstance();
}

declare global {
    interface Plugins {
        storage: () => Storage;
    }
  }