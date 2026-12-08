// The part of a file input's change event that file upload handlers read.
// A real ChangeEvent<HTMLInputElement> also satisfies it.
export interface FileInputChange {
    target: {files: FileList | null};
}

export function createFileInputChange(file: File): FileInputChange {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(file);

    return {target: {files: dataTransfer.files}};
}
