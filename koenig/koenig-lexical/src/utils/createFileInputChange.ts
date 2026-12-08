// The part of a file input's change event that file upload handlers read.
// A real ChangeEvent<HTMLInputElement> also satisfies it.
export interface FileInputChange {
    target: {files: FileList | null};
}

function getFileName(blob: Blob, fileName: string) {
    const extension = blob.type.split('/')[1]?.split('+')[0];

    if (!extension || fileName.includes('.')) {
        return fileName;
    }

    return `${fileName}.${extension === 'jpeg' ? 'jpg' : extension}`;
}

function createFileList(files: File[]) {
    const dataTransfer = new DataTransfer();
    files.forEach(file => dataTransfer.items.add(file));
    return dataTransfer.files;
}

export function createFileInputChangeFromBlob(blob: Blob, fileName = 'edited-image'): FileInputChange {
    const file = blob instanceof File ? blob : new File([blob], getFileName(blob, fileName), {type: blob.type});

    return {target: {files: createFileList([file])}};
}
