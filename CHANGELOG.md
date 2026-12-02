# Change Log

All notable changes to the F2Tools extension are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project partially adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html):
  - The major version (first number) represent "groundbreaking" changes, not API incomaptibility - as there's no API in this extension
  - The minor version represent additional functionalities
  - The patch version represent bugfixes

>You can take a closer look on the DeepDive section of The Forty2 Project site: [deepdive.tf2p.org](https://deepdive.tf2p.org), also, send us a message if you're interested in participating in its development. The links ("F2Links"; the path-looking strings in between --> and <) refer to the Items in its "The Abyss" section (inside "Deep Dive" one) in a way that the parts up until the last "\" represent nodes from the tree - well, file system paths originally but we mirror our file system to the site - and the ones separated by "." (dot) represent a yaml path.

---------------

## 3.5.1

### Bugs:

  - Link replacing fixes:
      -->Documents\Requirements\F2ToolsExtension\..F2LinkUpgrades..ReplaceLinks<
  - 


## 3.5.0

### Features:

  - Link replacing:
      -->Documents\Requirements\F2ToolsExtension\..F2LinkUpgrades..ReplaceLinks<

## 3.4.0

### Features:

  - Proper alignment in CSV Report generation


## 3.3.0

### Features:

  - IDHiearchy(n) now supports the bottom-up format

## 3.2.1

### Bugs:

  - VS Code is acting up: "Unable to write to User Settings because F2Tools.workspacePath is not a registered configuration."

## 3.2.0

### Features:

  - QueryDescription based CSV Report generation updates:
    - IDHierarchy(n) support
    - CSV Report can be re-generated from the CSV file itself

## 3.1.1

### Bugs:

  - Report needs to be generated twice for the changes to be taken into account: 
    
    -->Tasks\Software\F2ToolsExtension\..Bugs.."Report needs to be generated twice for the changes to be taken into account"<

  - The file name part in F2Link does not get generated for certain Items:
  
    -->Tasks\Software\F2ToolsExtension\..Bugs.."The file name part in F2Link does not get generated for certain Items"<

## 3.1.0

### Features:
  - QueryDescription based CSV report generation:
  
    -->Documents\Requirements\F2ToolsExtension\..QueryBasedCSV<
    
### Bugs:

  - The value of Id field is not taken into account if it's inside the additional properties part

    -->Tasks\Software\F2ToolsExtension\.Bugs.."The value of Id field is not taken into account if it's inside the additional properties part"<

## 2.0.26

### Bugs:

  - During Id link generation the value of the "Summary" field is used instead of the "Id" field

    -->Tasks\Software\F2ToolsExtension\.Bugs.."During Id link generation the value of the "Summary" field is used instead of the "Id" field"<

## 2.0.25

### Bugs:

  - During CSV Generation if the value of a property is not a string, it fails

    -->Tasks\Software\F2ToolsExtension\.Bugs.."During CSV Generation if the value of a property is not a string, it fails"<
  - During CSV Generation extra fields are added

    -->Tasks\Software\F2ToolsExtension\.Bugs.."During CSV Generation extra fields are added"<

## 2.0.1 - 2.0.24

- Lots of bugfixes

## 2.0.0

- First "public" version; up until this point the extension was only used internally