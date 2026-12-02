import path from 'path';

export class Utils
{
  public static GetRelativePathIfSubFolderOrThrow(sourceFolder: string, subFolder: string): string
  {
    var relativePath = this.TryGetRelativePathIfSubFolder(sourceFolder, subFolder);
    if (!relativePath)
      throw new Error("The folder \"" + subFolder + "\" is not a subfolder of \"" + sourceFolder + "\"");
    return relativePath;
  }

  public static TryGetRelativePathIfSubFolder(sourceFolder: string, subFolder: string): string | undefined
  {
    if (sourceFolder === "" || !path.isAbsolute(sourceFolder))
      return;

    const relativePath = path.relative(sourceFolder, subFolder);

    if (relativePath === ".." ||
      relativePath.startsWith(".." + path.sep) ||
      path.isAbsolute(relativePath))
    {
      return;
    }

    return relativePath;
  }
}