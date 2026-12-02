import { OutputChannelLogger, OutputChannelLogLevel } from "../Messaging";
import { F2YamlWorkspaceItem, InvalidOperationError, ItemRepresentationType, StandardItem } from "./BasicItems";
import { F2Link } from "./F2Link";
import { Folder } from "./Folder";
import { IdString } from "./IdString";
import { ItemList } from "./ItemList";
import * as vscode from 'vscode';
import * as yaml from 'yaml';
import * as path from "path";
import * as fs from 'fs';
import { Data } from "../Data";
import { ItemYamlHeaderType } from "./ItemHeader";
import { Utils } from "../Utils";

//TODO: move this somewhere else
function removeFrom(text: string, sequence: string): string
{
  const index = text.lastIndexOf(sequence);
  return index === -1 ? text : text.substring(0, index);
}

export interface IApplicationServices
{
  itemManager: IItemManager;
  itemRepository: IItemRepository;
}

export function createApplicationServices(
  workspaceRoot: string,
): IApplicationServices
{
  const yamlSerializer = new YamlSerializer();

  const itemRepository = new FileItemRepository(
    workspaceRoot,
    yamlSerializer,
  );


  const itemManager = new ItemManager(
    itemRepository,
    yamlSerializer
  );

  return {
    itemManager,
    itemRepository,
  };
}

export interface IItemRepository
{
  get workspaceRoot(): string;
  getRootWorkspaceItem(): Promise<F2YamlWorkspaceItem>;
  tryGetItem(link: F2Link): Promise<F2YamlWorkspaceItem | undefined>;
  tryGetItemAtOffset(fsPath: string, offset: number): Promise<F2YamlWorkspaceItem | undefined>;
  save(link: F2Link, item: F2YamlWorkspaceItem): Promise<void>;
}

export class FileItemRepository implements IItemRepository
{
  public get workspaceRoot(): string { return this._workspaceRoot; }


  public async getRootWorkspaceItem(): Promise<F2YamlWorkspaceItem>
  {
    if (this._workspaceItem === undefined)
      this._workspaceItem = await this.ResolveItemFromFolder(this._workspaceRoot);

    return this._workspaceItem;
  }

  private _ignorePaths: string[];

  constructor(
    private readonly _workspaceRoot: string,
    private readonly yamlSerializer: IYamlSerializer
  )
  {
    this._fsWatcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(
        _workspaceRoot,
        "**/*.{yml,yaml}",
      )
    );
    this._fsWatcher.onDidChange(this.fileChanged, this)
    this._fsWatcher.onDidCreate(this.fileCreated, this)
    this._fsWatcher.onDidDelete(this.fileDeleted, this)
    this._ignorePaths = vscode.workspace.getConfiguration(Data.MISC.EXTENSION_NAME).get<string[]>(Data.CONFIG.IGNORE_PATHS, []);
  }

  private shouldPathBeIgnored(fsPath: string): boolean
  {
    for (const ignorePath of this._ignorePaths)
    {      
      if (Utils.TryGetRelativePathIfSubFolder(path.resolve(this._workspaceRoot, ignorePath), fsPath))
        return true;
    }
    return false;
  }

  private _filesCreatedSinceLastLoad: Set<string> = new Set<string>();

  private async fileDeleted(uri: vscode.Uri)
  {
    this._filesCreatedSinceLastLoad.delete(uri.fsPath);
    const wsRelativePath = Utils.GetRelativePathIfSubFolderOrThrow(this._workspaceRoot, uri.fsPath);
    const removeItem = (parent: F2YamlWorkspaceItem): boolean =>
    {
      for (const child of parent.Children.Items)
      {
        if (child.YamlRepresentation.WSRelativePath === wsRelativePath)
          return parent.Children.Remove(child);
        if (removeItem(child))
          return true;
      }
      return false;
    };

    if (removeItem(await this.getRootWorkspaceItem()))
      OutputChannelLogger.logDebug("Removed Item corresponding to path: " + uri.fsPath);
    else
      OutputChannelLogger.logDebug("Couldn't find the Item corresponding to path: " + uri.fsPath);
  }

  private fileCreated(uri: vscode.Uri)
  {
    if (this.shouldPathBeIgnored(uri.fsPath))
      return;

    this._filesCreatedSinceLastLoad.add(uri.fsPath);
    OutputChannelLogger.logDebug("File marked to be added: " + uri.fsPath);
  }

  private fileChanged(uri: vscode.Uri)
  {
    const findItemWithPathRecursive = (item: F2YamlWorkspaceItem): F2YamlWorkspaceItem | undefined =>
    {
      if (item.YamlRepresentation.WSRelativePath === wsRelativePath)
        return item;
      for (let child of item.Children.Items)
      {
        const foundItem = findItemWithPathRecursive(child);
        if (foundItem)
          return foundItem;
      }
      return undefined;
    }

    if (this._filesCreatedSinceLastLoad.has(uri.fsPath))
      return;

    if (this.shouldPathBeIgnored(uri.fsPath))
      return;

    let wsRelativePath = path.relative(this._workspaceRoot, uri.fsPath);
    const foundItem = findItemWithPathRecursive(this._workspaceItem!);
    if (foundItem)
    {
      foundItem.YamlRepresentation.NeedsReload = true;
      if (OutputChannelLogger.LogLevel >= OutputChannelLogLevel.Debug)
        OutputChannelLogger.logDebug("File marked to be needing reload: " + foundItem.YamlRepresentation.WSRelativePath);
    }
    else
      OutputChannelLogger.logWarning("Can't find Item for reload: " + uri.fsPath);
  }

  //Plan with caching and fix:
  //  - Folder Item: 
  //    - item caching:
  //      - how do we say that its Items need to be reloaded?:
  //        - A flag: NeedsReload
  //        - If the link points to a Folder, before returning, it checks and reloads any files
  //        - we pass all file/folder to the "reloadIfNeeded" function - which reloads.
  //        - this is file based; Item based - to support Item level caching e.g. when Items are stored in the "cloud" - is next iterations somewhere
  //    - how do we find a link target?:
  //      - Ask the Folder to TryGetValue:
  //        - we need to update the TryGetValue function to support filepathparts as well
  //        - based on the storage method: if it's file/folder, then filepathpart
  //    - Item identification in Where:
  //      - IsDescendantOf(item: IF2YamlWorkspaceItem)  

  private _workspaceItem?: F2YamlWorkspaceItem;
  private _fsWatcher: vscode.FileSystemWatcher;

  async loadNewlyCreatedFiles()
  {
    if (this._filesCreatedSinceLastLoad.size === 0)
      return;

    const workspace = await this.getRootWorkspaceItem();
    const folders = new Map<string, F2YamlWorkspaceItem>();
    const files = new Set<string>();
    const indexFolder = (folder: F2YamlWorkspaceItem): void =>
    {
      folders.set(path.normalize(folder.YamlRepresentation.WSRelativePath), folder);
      for (const child of folder.Children.Items)
      {
        if (child.YamlRepresentation.RepresentationType === ItemRepresentationType.Folder)
          indexFolder(child);
        else if (child.YamlRepresentation.RepresentationType === ItemRepresentationType.File)
          files.add(path.normalize(child.YamlRepresentation.WSRelativePath));
      }
    };
    indexFolder(workspace);

    const getOrCreateFolder = (relativePath: string): F2YamlWorkspaceItem =>
    {
      const existing = folders.get(relativePath);
      if (existing)
        return existing;

      const parent = getOrCreateFolder(path.dirname(relativePath));
      const folder = new Folder();
      const name = path.parse(relativePath).name;
      folder.SetPropertyValue(Data.SYSTEM_CLASSES.STANDARDITEM.ID, IdString.GenerateFromString(name).Value);
      folder.SetPropertyValue(Data.SYSTEM_CLASSES.STANDARDITEM.SUMMARY, name);
      folder.YamlRepresentation.WSRelativePath = relativePath;
      folder.YamlRepresentation.RepresentationType = ItemRepresentationType.Folder;
      parent.Children.Add(folder);
      folders.set(relativePath, folder);
      return folder;
    };

    for (const relativePath of new Set([...this._filesCreatedSinceLastLoad].map(fullPath => Utils.GetRelativePathIfSubFolderOrThrow(this._workspaceRoot, fullPath))))
    {
      if (files.has(relativePath))
        continue;

      const folder = getOrCreateFolder(path.dirname(relativePath));
      const item = await this.ResolveItemFromFile(path.join(this._workspaceRoot, relativePath));
      if (item)
        folder.Children.Add(item);
    }

    this._filesCreatedSinceLastLoad.clear();
  }

  async tryGetFileItem(filePathLink: F2Link): Promise<F2YamlWorkspaceItem | undefined>
  {
    const reloadIfNeeded = async (item: F2YamlWorkspaceItem): Promise<F2YamlWorkspaceItem | undefined> => 
    {
      if (item.YamlRepresentation.RepresentationType === ItemRepresentationType.File)
      {
        if (item.YamlRepresentation.NeedsReload)
          return this.ResolveItemFromFile(path.join(this._workspaceRoot, item.YamlRepresentation.WSRelativePath), item);
        else
          return item;
      }
      else if (item.YamlRepresentation.RepresentationType === ItemRepresentationType.Folder)
      {
        if (item.YamlRepresentation.NeedsReload)
          return this.ResolveItemFromFolder(path.join(this._workspaceRoot, item.YamlRepresentation.WSRelativePath), item)

        for (let i = 0; i < item.Children.Items.length; i++)
        {
          let reloadedItem = await reloadIfNeeded(item.Children.Items[i]);
          if (reloadedItem === undefined)
          {
            item.Children.removeAt(i);
            i--;
          }
          else item.Children.setAt(i, reloadedItem)
        }
        return item;
      }
      else return item;
    }

    if (!filePathLink.IsPathLink())
      throw new InvalidOperationError("The link must be a path link.");

    if (filePathLink.FilePathParts.length === 0)
      return;

    await this.loadNewlyCreatedFiles();

    let fileOrFolder: F2YamlWorkspaceItem | undefined = (await this.getRootWorkspaceItem()).TryGetValue(filePathLink) as F2YamlWorkspaceItem | undefined;

    if (fileOrFolder)
      return await reloadIfNeeded(fileOrFolder);

    return undefined;

  }

  public async tryGetItemAtOffset(filePath: string, offset: number, deepestItemWithHeader: boolean = true): Promise<F2YamlWorkspaceItem | undefined>
  {
    var fsLink = F2Link.CreateFromPath(filePath, this.workspaceRoot);

    var fileItem = await this.tryGetFileItem(fsLink);
    if (!fileItem)
      return undefined;

    let deepestItem: F2YamlWorkspaceItem | undefined;
    let deepestDepth = -1;
    let smallestRange = Infinity;
    const findItemAtOffset = (item: F2YamlWorkspaceItem, depth: number): void =>
    {
      const range = item.YamlRepresentation.DocumentRange;
      if (range && (offset < range.Start || offset >= range.NodeEnd))
        return;

      if (range && (depth > deepestDepth || (depth === deepestDepth && range.NodeEnd - range.Start < smallestRange)))
      {
        deepestItem = item;
        deepestDepth = depth;
        smallestRange = range.NodeEnd - range.Start;
      }

      for (const child of item.Children)
        if (child instanceof F2YamlWorkspaceItem)
          findItemAtOffset(child, depth + 1);

      for (const value of item.PropertyValuesById.values())
      {
        if (value instanceof F2YamlWorkspaceItem)
          findItemAtOffset(value, depth + 1);
        else if (value instanceof ItemList)
          for (const child of value)
            if (child instanceof F2YamlWorkspaceItem)
              findItemAtOffset(child, depth + 1);
      }
    };

    findItemAtOffset(fileItem, 0);

    if (deepestItemWithHeader && deepestItem)
    {
      while (
        deepestItem.YamlRepresentation.RepresentationType === ItemRepresentationType.Node 
        && deepestItem.Header.HeaderType === ItemYamlHeaderType.None)
      {
        if (deepestItem.BelongsToItem)
          deepestItem = deepestItem.BelongsToItem;
        else return undefined;
      }
    }

    return deepestItem;
  }

  public async tryGetItem(link: F2Link): Promise<F2YamlWorkspaceItem | undefined>
  {
    if (link.FilePathParts.length === 0)
      return;

    let f2LinkToFile = F2Link.CreateFromParts([...link.FilePathParts], [], false);
    let fileItem = await this.tryGetFileItem(f2LinkToFile);
    if (fileItem === undefined) //i.e. the file got deleted
      throw new Error("Can't re-load file/folder - did the file get deleted?: " + f2LinkToFile);

    return fileItem.TryGetValue(F2Link.CreateFromParts([], [...link.YamlPathParts], link.isLocalLink)) as F2YamlWorkspaceItem | undefined;
  }

  save(link: F2Link, item: F2YamlWorkspaceItem): Promise<void>
  {
    throw new Error("Method not implemented.");
  }

  // async LoadFileOrFolderFromLink(link: F2Link): Promise<F2YamlWorkspaceItem | undefined>
  // {
  //   const workspaceRelativePath = link.FilePathString;
  //   let filePath = path.join(this._workspaceRoot, workspaceRelativePath);

  //   try
  //   {      
  //     if (!fs.existsSync(filePath))
  //     {
  //       if (path.extname(filePath) !== "")
  //         throw new Error("Can't find file: " + filePath);
  //       filePath = replaceExtension(filePath, "yml");
  //       if (!fs.existsSync(filePath))
  //       {
  //         filePath = replaceExtension(filePath, "yaml");
  //         if (!fs.existsSync(filePath))
  //           throw new Error("Can't find file: " + filePath);
  //       }
  //     }      

  //     const stat = await vscode.workspace.fs.stat(vscode.Uri.file(filePath));
  //     if ((stat.type & vscode.FileType.Directory) !== 0)
  //       return await this.ResolveItemFromFolder(filePath);

  //     if ((stat.type & vscode.FileType.File) !== 0)
  //     {
  //       return await this.ResolveItemFromFile(filePath);
  //     }
  //   }
  //   catch (err: any)
  //   {
  //     OutputChannelLogger.logWarning(`Unable to resolve link ${link.toString()}: ${String(err?.message ?? err)}`);
  //   }

  //   return;
  // }

  private async ResolveItemFromFolder(folderPath: string, folder: F2YamlWorkspaceItem | undefined = undefined): Promise<F2YamlWorkspaceItem>
  {
    OutputChannelLogger.logDebug("Parsing folder: " + folderPath);
    if (folder === undefined)
      folder = new Folder();
    else folder.Reset()
    const fileNameWoExt = path.parse(folderPath).name;
    folder.SetPropertyValue(Data.SYSTEM_CLASSES.STANDARDITEM.ID, IdString.GenerateFromString(fileNameWoExt).Value);
    folder.SetPropertyValue(Data.SYSTEM_CLASSES.STANDARDITEM.SUMMARY, fileNameWoExt);
    folder.YamlRepresentation.WSRelativePath = path.relative(this._workspaceRoot, folderPath);
    folder.YamlRepresentation.RepresentationType = ItemRepresentationType.Folder;

    const fsEntries = await vscode.workspace.fs.readDirectory(vscode.Uri.file(folderPath));
    for (const [name, type] of fsEntries)
    {
      const childPath = path.join(folderPath, name);

      if (this.shouldPathBeIgnored(childPath))
      {
        OutputChannelLogger.logDebug("Skipping folder: " + childPath);
        continue;
      }

      if ((type & vscode.FileType.Directory) !== 0)
      {
        const nestedFolder = await this.ResolveItemFromFolder(childPath);
        folder.Children.Add(nestedFolder);
        continue;
      }

      if ((type & vscode.FileType.File) !== 0 && (name.endsWith('.yml') || name.endsWith('.yaml')))
      {
        const item = await this.ResolveItemFromFile(childPath);
        if (item)
          folder.Children.Add(item);
      }
    }

    return folder;
  }

  private async ResolveItemFromFile(filePath: string, item: F2YamlWorkspaceItem | undefined = undefined): Promise<F2YamlWorkspaceItem | undefined>
  {
    try
    {
      OutputChannelLogger.logDebug("Parsing file: " + filePath);
      const fileBytes = await vscode.workspace.fs.readFile(vscode.Uri.file(filePath));
      const content = removeFrom(Buffer.from(fileBytes).toString('utf8'), "<EOF>");
      const yamlDoc = yaml.parseDocument(content);
      const rootNode = yamlDoc.contents;
      if (!rootNode || !F2YamlWorkspaceItem.IsItemYaml(rootNode))
      {
        OutputChannelLogger.logInfo(`Skipping non-item yaml file: ${filePath}`);
        return undefined;
      }

      if (item === undefined)
        item = new F2YamlWorkspaceItem();
      else
        item.Reset();

      await item.ImportFromYamlNode(rootNode as yaml.YAMLMap | yaml.Pair<yaml.Scalar, yaml.Node>);
      const fileNameWoExt = path.parse(filePath).name;
      item.SetPropertyValue(Data.SYSTEM_CLASSES.STANDARDITEM.ID, IdString.GenerateFromString(fileNameWoExt).Value);
      item.SetPropertyValue(Data.SYSTEM_CLASSES.STANDARDITEM.SUMMARY, fileNameWoExt);
      item.YamlRepresentation.WSRelativePath = path.relative(this._workspaceRoot, filePath);
      item.YamlRepresentation.RepresentationType = ItemRepresentationType.File;
      return item;
    }
    catch (err: any)
    {
      OutputChannelLogger.logWarning(`Skipping invalid yaml file ${filePath}: ${String(err)}`);
      return undefined;
    }
  }

}

export interface IYamlSerializer
{
  parse<T>(content: string): T;
  stringify<T>(value: T): string;
}

export class YamlSerializer implements IYamlSerializer
{
  parse<T>(content: string): T
  {
    throw new Error("Method not implemented.");
  }
  stringify<T>(value: T): string
  {
    throw new Error("Method not implemented.");
  }

}

export interface IItemManager
{
  getRootWorkspaceItem(): Promise<F2YamlWorkspaceItem>;
  get workspaceRoot(): string;
  tryGetItem(f2Link: F2Link): Promise<F2YamlWorkspaceItem | undefined>;
  tryGetItemAtOffset(fsPath: string, offset: number): Promise<F2YamlWorkspaceItem | undefined>;

  // updateItem(filePath: string,
  //   modify: (item: F2YamlWorkspaceItem) => void,
  // ): Promise<F2YamlWorkspaceItem>;
}

export class ItemManager implements IItemManager
{
  public get workspaceRoot(): string { return this.repository.workspaceRoot; }
  public async getRootWorkspaceItem(): Promise<F2YamlWorkspaceItem> { return this.repository.getRootWorkspaceItem();}

  constructor(
    private readonly repository: IItemRepository,
    private readonly yaml: IYamlSerializer,
  ) { }

  async tryGetItemAtOffset(fsPath: string, offset: number): Promise<F2YamlWorkspaceItem | undefined>
  {
    return await this.repository.tryGetItemAtOffset(fsPath, offset);
  }

  async tryGetItem(f2Link: F2Link): Promise<F2YamlWorkspaceItem | undefined>
  {
    return await this.repository.tryGetItem(f2Link);
  }

  // async updateItem(
  //   filePath: string,
  //   modify: (item: F2YamlWorkspaceItem) => void,
  // ): Promise<F2YamlWorkspaceItem>
  // {
  //   const item = await this.repository.tryLoad(F2Link.CreateFromParts([filePath], []));

  //   if (!item)
  //     throw new Error(`Unable to load item for path: ${filePath}`);

  //   modify(item);

  //   await this.repository.save(F2Link.CreateFromParts([filePath], []), item);

  //   return item;
  // }
}
