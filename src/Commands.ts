import { Timer } from "./timer";
import { VsCodeUtils } from "./VsCodeUtils";
import { OutputChannelLogger } from './Messaging';
import { StringOperations } from "./StringOperations";
import { Message } from './Messaging';
import * as vscode from 'vscode';
import * as yaml from 'yaml';
import { F2yamlLinkExtractor } from "./f2yamlLinkExtractor";
import { YamlTaskOperations } from "./YamlOperations";
import { LinkFollower } from "./linkFollower";
import { Data } from "./Data";
import { CSVOperations } from "./CSV-Operations";
import { QueryExecution } from "./QueryExecution";
import path from "path";
import { existsSync, readFileSync } from "fs";
import { F2Link, YamlPathPart } from "./Items/F2Link";
import { IItemManager } from "./Items/ItemManager";
import { F2YamlWorkspaceItem, InvalidOperationError, ItemRepresentationType, LinkTypePreference } from "./Items/BasicItems";


class LinkInformation
{
  public constructor(
    private _linkText: string,
    private _filePath: string,
    private _yamlPathPartsInsideItem: YamlPathPart[]
  ) { };

  public get linkText(): string { return this._linkText; }

  public get filePath(): string { return this._filePath; }
  public get yamlPathPartsInsideItem(): YamlPathPart[] { return this._yamlPathPartsInsideItem; }

  public toString(): string
  {
    return this._linkText + " in file " + this._filePath + "; yamlPathParts inside: " + this._yamlPathPartsInsideItem.join(".");
  }

}

export class LinkReplacer
{
  public constructor(private _itemManager: IItemManager) { }

  private _foundLinks: LinkInformation[] = [];

  public async replaceMarked()
  {
    throw new Error('Method not implemented.');
  }

  private async getItemUnderTheCursor(): Promise<F2YamlWorkspaceItem | undefined>
  {
    const activeDoc = VsCodeUtils.getActiveDoc();
    const offset = activeDoc.offsetAt(VsCodeUtils.getCursorPosition());
    return await this._itemManager.tryGetItemAtOffset(activeDoc.fileName, offset);        
  }

  public async replaceToIdLink()
  {
    const itemInQuestion = await this.getItemUnderTheCursor();

    if (!itemInQuestion || itemInQuestion.YamlRepresentation.RepresentationType === ItemRepresentationType.Folder)
    {
      Message.err("Can't find an Item under the current cursor position.");
      return;
    }

    if (this._foundLinks.length === 0)
    {
      Message.err("No links are marked to be replaced - the F2Tools.F2Links.MarkToRepl should be issued first.");
      return;
    }

    const newLinkToItem = itemInQuestion.GetF2Link(LinkTypePreference.Id);

    for (const linkInfo of this._foundLinks)
    {
      let newLinkText: string = F2Link.AppendPartsToLink(newLinkToItem, linkInfo.yamlPathPartsInsideItem).toString();      

      if (!existsSync(linkInfo.filePath))
      {
        OutputChannelLogger.logWarning("Can't find file " + linkInfo.filePath + " containing link: " + linkInfo.linkText)
        continue;
      }
      const document = await vscode.workspace.openTextDocument(vscode.Uri.file(linkInfo.filePath));
      const offset = document.getText().indexOf(linkInfo.linkText);
      if (offset === -1)
        continue;

      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, new vscode.Range(
        document.positionAt(offset),
        document.positionAt(offset + linkInfo.linkText.length)
      ), newLinkText);
      if (!await vscode.workspace.applyEdit(edit))
        throw new Error("Failed to replace link in " + linkInfo.filePath);
      if (!await document.save())
        throw new Error("Failed to save " + linkInfo.filePath);
    }
  }

  public async resetAndMarkToReplace()
  {
    let itemInQuestion = await this.getItemUnderTheCursor();

    if (!itemInQuestion || itemInQuestion.YamlRepresentation.RepresentationType === ItemRepresentationType.Folder)
    {
      Message.err("Can't find an Item under the current cursor position.");
      return;
    }

    let rootItem = await this._itemManager.getRootWorkspaceItem();

    this._foundLinks = LinkReplacer.discoverLinksToItem(itemInQuestion, rootItem, this._itemManager.workspaceRoot);
        
    Message.info("Found " + this._foundLinks.length + " F2Links.\nIssue one of the F2Tools.F2Links.Replace* commands when done.");
    OutputChannelLogger.logInfo("Links found:\n" + this._foundLinks.join('\n'));
  }

  static discoverLinksToItem(itemInQuestion: F2YamlWorkspaceItem, rootItem: F2YamlWorkspaceItem, workspaceRootPath: string): LinkInformation[]
  {
    const results: LinkInformation[] = [];
    //const filePathsInWorkspace: string[] = [];
    const fileItems: F2YamlWorkspaceItem[] = [];
    const collectFiles = (item: F2YamlWorkspaceItem): void =>
    {
      if (item.YamlRepresentation.RepresentationType === ItemRepresentationType.File)
      {
        //filePathsInWorkspace.push(path.join(workspaceRootPath, item.YamlRepresentation.WSRelativePath));
        fileItems.push(item);
      }
      else
      {
        for (const child of item.Children)
          if (child instanceof F2YamlWorkspaceItem)
            collectFiles(child);
      }
    };

    collectFiles(rootItem);

    let filePathToItemInQuestion = itemInQuestion.GetContainingFileWsRelativePath();
    if (filePathToItemInQuestion === undefined)
      throw new InvalidOperationError();

    filePathToItemInQuestion = filePathToItemInQuestion.slice(
      0, filePathToItemInQuestion.length - path.extname(filePathToItemInQuestion).length
    );

    for (let fileItem of fileItems)
    {
      const filePath = path.join(workspaceRootPath, fileItem.YamlRepresentation.WSRelativePath);
      const content = readFileSync(filePath, 'utf8');
      let start = content.indexOf('-->');
      while (start !== -1)
      {
        const nextStart = content.indexOf('-->', start + 3);
        let end = content.indexOf('<', start + 3);

        while (end !== -1 && (nextStart === -1 || end < nextStart))
        {
          if (content[end - 1] === '.')
          {
            end = content.indexOf('<', end + 1);
            continue;
          }
          const linkText = content.slice(start, end + 1);
          const link = F2Link.TryParseStringOrGetError(linkText);
          if (link instanceof F2Link)
          {
            if (link.isLocalLink)
              OutputChannelLogger.logDebug("Found local link - skipping for now.:" + link.toString());
            else if (link.FilePathString === filePathToItemInQuestion)       
            {
              let yamlPathPartsInsideItem = this.getYamlPathPartsInsideItemIfLinkPointsToIt(link, itemInQuestion, rootItem, fileItem);
              if (yamlPathPartsInsideItem)
              {
                results.push(new LinkInformation(linkText, filePath, yamlPathPartsInsideItem));
              }
            }
            break; 
          }
          end = content.indexOf('<', end + 1);
        }
        start = nextStart;
      }
    }

    return results;
  }

  private static getYamlPathPartsInsideItemIfLinkPointsToIt(link: F2Link, itemInQuestion: F2YamlWorkspaceItem,
    rootItem: F2YamlWorkspaceItem, sourceFileItem: F2YamlWorkspaceItem): YamlPathPart[] | undefined
  {
    const fileItem = link.FilePathParts.length === 0
      ? sourceFileItem
      : rootItem.TryGetValue(link.GetPathLink());
    if (!(fileItem instanceof F2YamlWorkspaceItem))
      return;

    try
    {
      for (let length = link.YamlPathParts.length; length >= 0; length--)
      {
        if (fileItem.TryGetValue(F2Link.CreateFromParts([], link.YamlPathParts.slice(0, length), link.isLocalLink)) === itemInQuestion)
          return link.YamlPathParts.slice(length);
      }
    }
    catch
    {
      return;
    }
    return;
  }
}

export class Commands
{

  public static async executeQuery(itemManager: IItemManager)
  {
    const queryExecution = new QueryExecution(itemManager);
    const activeDoc = VsCodeUtils.getActiveDoc();
    const cursorPosition = VsCodeUtils.getCursorPosition();

    // await this.loadAllFilesFromWS();
    // return;

    try
    {
      let queryDescription = await queryExecution.ExtractAndVerifyQueryDescriptionUnderCursor(activeDoc, cursorPosition);
      OutputChannelLogger.logDebug("Extracted QueryDescription:\n" + queryDescription?.toString());
      let generatedCSV = await queryExecution.GenerateReport(queryDescription);

      let outputFilePath = queryDescription.OutputFile.trim();
      if (outputFilePath.length > 0)
      {
        if (!path.isAbsolute(outputFilePath))
        {
          outputFilePath = path.join(VsCodeUtils.tryGetRootPath() ?? path.dirname(activeDoc.uri.fsPath), outputFilePath);
        }
      } else
      {
        const sourceDir = path.dirname(activeDoc.uri.fsPath);
        const sourceFileName = path.parse(activeDoc.uri.fsPath).name;
        outputFilePath = path.join(sourceDir, `${sourceFileName}.csv`);

        let suffix = 1;
        while (true)
        {
          try
          {
            await vscode.workspace.fs.stat(vscode.Uri.file(outputFilePath));
            outputFilePath = path.join(sourceDir, `${sourceFileName}(${suffix}).csv`);
            suffix++;
          } catch
          {
            break;
          }
        }
      }

      await vscode.workspace.fs.writeFile(
        vscode.Uri.file(outputFilePath),
        Buffer.from(generatedCSV, 'utf8')
      );

      Message.info("Csv generated into: " + outputFilePath);
    }
    catch (err: any)
    {
      Message.err(err.message);
    }

  }

  //TODO: remove this once 
  static async loadAllFilesFromWS(itemManager: IItemManager)
  {
    let start = performance.now();
    let item = await itemManager.tryGetItem(F2Link.Empty);

    OutputChannelLogger.logInfo(`Parsing 1st round took ${(performance.now() - start).toFixed(4)} ms`);

    start = performance.now();
    item = await itemManager.tryGetItem(F2Link.Empty);

    OutputChannelLogger.logInfo(`Parsing 2nd round took ${(performance.now() - start).toFixed(4)} ms`);

    start = performance.now();
    let itemsToString: string = item!.toString() + "\n\n****************\n\n";
    OutputChannelLogger.logInfo(`Tostring took ${(performance.now() - start).toFixed(4)} ms`);

    let activeDoc = VsCodeUtils.getActiveDoc();
    let outputFilePath: string = "TestOutput.yaml";
    outputFilePath = path.join(VsCodeUtils.tryGetRootPath() ?? path.dirname(activeDoc.uri.fsPath), outputFilePath);
    await vscode.workspace.fs.writeFile(
      vscode.Uri.file(outputFilePath),
      Buffer.from(itemsToString, 'utf8')
    );
  }

  public static async writeBackFromReport()
  {
    throw new Error('Method not implemented.');
  }

  private static srCode?: string;
  private static srDocUri?: vscode.Uri;
  private static srEntry?: yaml.YAMLMap<unknown, unknown>;

  public static async specifyStandupReport()
  {
    try
    {
      if (Timer.isTaskRunnig()) await this.stopTask();
      const srDoc = VsCodeUtils.getActiveDoc();
      const srCode = StringOperations.extractSrCode(srDoc);
      this.srDocUri = srDoc.uri;
      this.srCode = srCode;

      Message.info(Data.MESSAGES.INFO.SR_SPECIFIED(srCode));
    } catch (error: any)
    {
      Message.err(error.message);
    }
  }

  public static async selectTask(): Promise<void>
  {
    try
    {
      const activeDoc = VsCodeUtils.getActiveDoc();
      const cursorPosition = VsCodeUtils.getCursorPosition();
      if (!this.srCode || !this.srDocUri) throw new Error(Data.MESSAGES.ERRORS.RUN_SPECIFY_SR_FIRST);

      if (Timer.isTaskRunnig()) await this.stopTask();
      let yamlLink = await StringOperations.getYamlLink(activeDoc, cursorPosition);
      if (!yamlLink) yamlLink = await F2yamlLinkExtractor.createF2YamlSummaryLink(activeDoc, cursorPosition);

      const isthisTask = StringOperations.isThisTask(yamlLink);

      if (!isthisTask) throw new Error(Data.MESSAGES.ERRORS.NOT_A_TASK);

      await Timer.startTimer();
      const startTime = await Timer.giveStartTime();
      const srEntry = YamlTaskOperations.createSrEntry(yamlLink, startTime);

      let srEntryIndex = await YamlTaskOperations.checkIfTaskIsAlreadyInSr(srEntry, this.srCode, this.srDocUri);
      if (srEntryIndex === -1) await YamlTaskOperations.moveEntryToWasInSr(srEntry, this.srCode, this.srDocUri);

      this.srEntry = srEntry;

      Message.info(Data.MESSAGES.INFO.TASK_SELECTED(yamlLink));
    } catch (error: any)
    {
      Message.err(error.message);
    }
  }

  public static pauseOrResumeTask()
  {
    if (!Timer.isTaskRunnig())
    {
      Message.err(Data.MESSAGES.ERRORS.NO_ACTIVE_TASK);
      return;
    }
    Timer.pauseResumeTimer();
  }

  public static async stopTask()
  {
    try
    {
      if (!this.srDocUri || !this.srEntry || !this.srCode || !Timer.isTaskRunnig()) throw new Error(Data.MESSAGES.ERRORS.NO_ACTIVE_TASK);
      const duration = Timer.stopTimer();
      await YamlTaskOperations.updateSrEntryDuration(this.srEntry, this.srCode, this.srDocUri, duration);
      this.srEntry = undefined;
    } catch (error: any)
    {
      Message.err(error.message);
    }
  }

  public static async generateWorkLogs()
  {
    const srDoc = VsCodeUtils.getActiveDoc();
    const srCode = StringOperations.extractSrCode(srDoc);
    try
    {
      if (srCode === this.srCode && Timer.isTaskRunnig()) await this.stopTask();
      let workLogGenerated = await YamlTaskOperations.generateWorkLogs(srCode, srDoc.uri);
      if (!workLogGenerated) return
      Message.info(Data.MESSAGES.INFO.WORKLOG_GENERATED);
    } catch (error: any)
    {
      Message.err(error.message);
    }
  }

  static async generateCSV()
  {
    try
    {
      const activeDoc = VsCodeUtils.getActiveDoc();
      const cursorPosition = VsCodeUtils.getCursorPosition();
      const csvEntry = await CSVOperations.generateCSV(activeDoc, cursorPosition);
      Message.info(Data.MESSAGES.INFO.COPIED_TO_CLIPBOARD(csvEntry));
      VsCodeUtils.pasteIntoClipboard(csvEntry);
    } catch (error: any)
    {
      Message.err(error.message);
    }
  }

  public static async extractF2YamlSummaryLink()
  {
    try
    {
      const activeDoc = VsCodeUtils.getActiveDoc();
      const cursorPosition = VsCodeUtils.getCursorPosition();
      let f2YamlSymmaryLink = await StringOperations.getYamlLink(activeDoc, cursorPosition);
      if (!f2YamlSymmaryLink) f2YamlSymmaryLink = await F2yamlLinkExtractor.createF2YamlSummaryLink(activeDoc, cursorPosition);
      Message.info(Data.MESSAGES.INFO.COPIED_TO_CLIPBOARD(f2YamlSymmaryLink));
      VsCodeUtils.pasteIntoClipboard(f2YamlSymmaryLink);
    } catch (error: any)
    {
      Message.err(error.message);
    }
  }

  static async extractF2YamlIdLink()
  {
    try
    {
      const activeDoc = VsCodeUtils.getActiveDoc();
      const cursorPosition = VsCodeUtils.getCursorPosition();
      let f2YamlIdLink = await StringOperations.getYamlLink(activeDoc, cursorPosition);
      if (!f2YamlIdLink) f2YamlIdLink = await F2yamlLinkExtractor.createF2YamlIdLink(activeDoc, cursorPosition);
      Message.info(Data.MESSAGES.INFO.COPIED_TO_CLIPBOARD(f2YamlIdLink));
      VsCodeUtils.pasteIntoClipboard(f2YamlIdLink);
    } catch (error: any)
    {
      Message.err(error.message);
    }
  }

  public static async followF2yamlLink()
  {
    try
    {
      const activeDoc = VsCodeUtils.getActiveDoc();
      const cursorPosition = VsCodeUtils.getCursorPosition();
      let yamlLink = await StringOperations.getYamlLink(activeDoc, cursorPosition);
      if (!yamlLink) throw new Error(Data.MESSAGES.ERRORS.NO_LINK_FOUND);
      if (activeDoc.languageId === "csv") yamlLink = StringOperations.removeExtraQuotes(yamlLink);
      LinkFollower.followF2yamlLink(yamlLink);
    } catch (error: any)
    {
      Message.err(error.message);
    }
  }
}
