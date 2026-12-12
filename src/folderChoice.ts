// Which folder of a workspace Skírnir works in. No VS Code imports, so it can be tested with plain Node.

/**
 * The folder of the file being edited, if it is one of the workspace's. Otherwise the folder used last,
 * if it is still there, so looking at a terminal or a settings page changes nothing. Otherwise the first.
 */
export function chooseFolder(folders: readonly string[], editorFolder?: string, last?: string): string | undefined {
  if (editorFolder && folders.includes(editorFolder)) {
    return editorFolder;
  }
  if (last && folders.includes(last)) {
    return last;
  }
  return folders[0];
}
