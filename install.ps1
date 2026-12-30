# Downloads Form into ~/Form and runs its setup. It doesn't need admin rights.
# Usage: powershell -ExecutionPolicy Bypass -File .\install.ps1 -Agent claude
# Local test archives can be passed with -Archive PATH or FORM_ARCHIVE.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Fail([string]$Message) {
  throw $Message
}

$tempRoot = $null
$staging = $null
$exitCode = 0

try {
  if ($env:OS -ne 'Windows_NT') {
    Fail 'install.ps1 is for Windows. On macOS or Linux, use install.sh.'
  }

  $isAdministrator = $false
  try {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = New-Object Security.Principal.WindowsPrincipal($identity)
    $isAdministrator = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  } catch { }
  # GitHub's test computers only have an administrator account.
  if ($isAdministrator -and $env:GITHUB_ACTIONS -ne 'true') {
    Fail 'Run this again without an administrator PowerShell.'
  }

  $setupArgs = New-Object System.Collections.Generic.List[string]
  $archive = $env:FORM_ARCHIVE
  if ([string]::IsNullOrWhiteSpace($archive)) {
    $archive = 'https://github.com/liammmcauliffe/form/archive/refs/heads/main.zip'
  }

  $index = 0
  while ($index -lt $args.Count) {
    $argument = [string]$args[$index]
    if ($argument -match '^(?:--?archive|/archive)(?:=|:)(.+)$') {
      $archive = $Matches[1]
      $index += 1
      continue
    }
    if ($argument -match '^(?:--?archive|/archive)$') {
      if ($index + 1 -ge $args.Count) { Fail 'Archive needs a file path or URL.' }
      $archive = [string]$args[$index + 1]
      $index += 2
      continue
    }
    if ($argument -match '^(?:--?agent|/agent)(?:=|:)(.+)$') {
      $setupArgs.Add('--agent')
      $setupArgs.Add($Matches[1])
      $index += 1
      continue
    }
    if ($argument -match '^(?:--?agent|/agent)$') {
      if ($index + 1 -ge $args.Count) { Fail 'Agent needs a name, such as claude or cursor.' }
      $setupArgs.Add('--agent')
      $setupArgs.Add([string]$args[$index + 1])
      $index += 2
      continue
    }
    $setupArgs.Add($argument)
    $index += 1
  }

  function Test-Node {
    if ($null -eq (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
    if ($null -eq (Get-Command npm -ErrorAction SilentlyContinue)) { return $false }
    $major = 0
    $text = & node -p "process.versions.node.split('.')[0]" 2>$null
    return ($LASTEXITCODE -eq 0 -and [int]::TryParse(([string]$text).Trim(), [ref]$major) -and $major -ge 20)
  }

  # Puts a copy of Node in the person's own app folder. It's outside Form's folder so that
  # Chrome can keep running it while an update replaces Form.
  function Install-Node([string]$Folder, [string]$Temp) {
    # Tests point this at a local server.
    $site = $env:FORM_NODE_SITE
    if ([string]::IsNullOrWhiteSpace($site)) { $site = 'https://nodejs.org/dist/latest-v24.x' }
    $chip = 'x64'
    if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64' -or $env:PROCESSOR_ARCHITEW6432 -eq 'ARM64') { $chip = 'arm64' }
    $nodeZip = Join-Path $Temp 'node.zip'
    $sums = Join-Path $Temp 'node-sums.txt'
    $previousProgress = $ProgressPreference
    try {
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      $ProgressPreference = 'SilentlyContinue'
      Invoke-WebRequest -UseBasicParsing -Uri "$site/SHASUMS256.txt" -OutFile $sums -ErrorAction Stop
      $line = Get-Content -LiteralPath $sums | Where-Object { $_ -match "^[0-9a-f]{64}  node-v[0-9.]+-win-$chip\.zip$" } | Select-Object -First 1
      if ($null -eq $line) { throw 'missing' }
      $expected, $name = $line -split '\s+', 2
      Invoke-WebRequest -UseBasicParsing -Uri "$site/$name" -OutFile $nodeZip -ErrorAction Stop
    } catch {
      Fail "Node couldn't be downloaded. Check your internet connection, then try again."
    } finally {
      $ProgressPreference = $previousProgress
    }
    if ((Get-FileHash -LiteralPath $nodeZip -Algorithm SHA256).Hash -ne $expected) { Fail 'The Node download was damaged. Try again.' }
    $parent = Split-Path -Parent $Folder
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
    $unpacked = Join-Path $parent ('.node-' + [Guid]::NewGuid().ToString('N'))
    try {
      Add-Type -AssemblyName System.IO.Compression.FileSystem
      [System.IO.Compression.ZipFile]::ExtractToDirectory($nodeZip, $unpacked)
      if (Test-Path -LiteralPath $Folder) { Remove-Item -LiteralPath $Folder -Recurse -Force -ErrorAction Stop }
      Move-Item -LiteralPath (Join-Path $unpacked ($name -replace '\.zip$', '')) -Destination $Folder -ErrorAction Stop
    } catch {
      Fail "Node couldn't be saved in $Folder. Close Chrome, then try again."
    } finally {
      if (Test-Path -LiteralPath $unpacked) { Remove-Item -LiteralPath $unpacked -Recurse -Force -ErrorAction SilentlyContinue }
    }
  }

  function Find-Chrome {
    $candidates = New-Object System.Collections.Generic.List[string]
    if (-not [string]::IsNullOrWhiteSpace($env:FORM_APPS_FOLDER)) {
      foreach ($folder in $env:FORM_APPS_FOLDER.Split([IO.Path]::PathSeparator)) {
        if ([string]::IsNullOrWhiteSpace($folder)) { continue }
        $candidates.Add((Join-Path $folder 'Google\Chrome\Application\chrome.exe'))
        $candidates.Add((Join-Path $folder 'Google Chrome.app'))
      }
    }
    if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
      $candidates.Add((Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'))
    }
    if (-not [string]::IsNullOrWhiteSpace(${env:ProgramFiles(x86)})) {
      $candidates.Add((Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'))
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
      $candidates.Add((Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe'))
    }
    foreach ($candidate in $candidates) {
      if (Test-Path -LiteralPath $candidate) { return $candidate }
    }
    $chromeCommand = Get-Command chrome -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($null -ne $chromeCommand) { return $chromeCommand.Source }
    return $null
  }

  if ($null -eq (Find-Chrome)) {
    Fail 'Form needs Google Chrome. Install it from https://www.google.com/chrome, then try again.'
  }

  $homeDir = $HOME
  if ([string]::IsNullOrWhiteSpace($homeDir)) {
    $homeDir = [Environment]::GetFolderPath('UserProfile')
  }
  if ([string]::IsNullOrWhiteSpace($homeDir)) {
    Fail 'Form could not find your home folder.'
  }
  $destination = Join-Path $homeDir 'Form'

  function Assert-SafeDestination([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) { return }
    $item = Get-Item -LiteralPath $Path -Force
    if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
      Fail "There's already something else at $Path. Move or rename it, then try again."
    }
    if (-not $item.PSIsContainer) {
      Fail "There's already something else at $Path. Move or rename it, then try again."
    }
    if (@(Get-ChildItem -LiteralPath $Path -Force).Count -eq 0) { return }

    $packageFile = Join-Path $Path 'package.json'
    $isForm = $false
    if (Test-Path -LiteralPath $packageFile -PathType Leaf) {
      try {
        $package = Get-Content -LiteralPath $packageFile -Raw | ConvertFrom-Json
        if ($null -ne $package -and ($package.PSObject.Properties.Name -contains 'name') -and $package.name -eq 'form') {
          $isForm = $true
        }
      } catch { }
    }
    if (-not $isForm) {
      Fail "There's already something else at $Path. Move or rename it, then try again."
    }
    if (Test-Path -LiteralPath (Join-Path $Path '.git')) {
      Fail "$Path is a Git copy of Form. Update it with git pull, then run $(Join-Path $Path 'form.cmd') setup."
    }
  }

  Assert-SafeDestination $destination

  $tempRoot = Join-Path ([IO.Path]::GetTempPath()) ('form-install-' + [Guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $tempRoot -Force | Out-Null
  $zipPath = Join-Path $tempRoot 'form.zip'

  if (-not (Test-Node)) {
    $nodeFolder = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Form\node'
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) { $nodeFolder = Join-Path $env:LOCALAPPDATA 'Form\node' }
    $env:PATH = $nodeFolder + [IO.Path]::PathSeparator + $env:PATH
    if (-not (Test-Node)) {
      Install-Node $nodeFolder $tempRoot
      if (-not (Test-Node)) { Fail "The Node that Form downloaded doesn't run on this computer. Install Node 20 or later from https://nodejs.org, then try again." }
      Write-Host '[ok] Downloaded Node, which Form runs on'
    }
  }

  $localArchive = $null
  if ($archive -match '^file://') {
    try {
      $localArchive = ([Uri]$archive).LocalPath
    } catch {
      Fail "Form couldn't be downloaded. Check the archive path, then try again."
    }
  } elseif ($archive -notmatch '^[A-Za-z][A-Za-z0-9+.-]*://') {
    $localArchive = $archive
  }

  if ($null -ne $localArchive) {
    if (-not (Test-Path -LiteralPath $localArchive -PathType Leaf)) {
      Fail "Form couldn't be downloaded. Check the archive path, then try again."
    }
    Copy-Item -LiteralPath $localArchive -Destination $zipPath -Force
  } else {
    $previousProgress = $ProgressPreference
    try {
      [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
      $ProgressPreference = 'SilentlyContinue'
      Invoke-WebRequest -UseBasicParsing -Uri $archive -OutFile $zipPath -ErrorAction Stop
    } catch {
      Fail "Form couldn't be downloaded. Check your internet connection, then try again."
    } finally {
      $ProgressPreference = $previousProgress
    }
  }

  $staging = Join-Path $homeDir ('.form-install-' + [Guid]::NewGuid().ToString('N'))
  try {
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $unpackedFull = [IO.Path]::GetFullPath($staging)
    $prefix = $unpackedFull.TrimEnd([IO.Path]::DirectorySeparatorChar, [IO.Path]::AltDirectorySeparatorChar) + [IO.Path]::DirectorySeparatorChar
    $zip = [System.IO.Compression.ZipFile]::OpenRead($zipPath)
    try {
      if ($zip.Entries.Count -eq 0) { Fail 'The Form download was damaged. Try again.' }
      foreach ($entry in $zip.Entries) {
        if ([string]::IsNullOrEmpty($entry.FullName)) { continue }
        if ($entry.FullName.IndexOf(':') -ge 0) { Fail 'The Form download was damaged. Try again.' }
        $unixType = ($entry.ExternalAttributes -shr 16) -band 0xF000
        if ($unixType -eq 0xA000) { Fail 'The Form download was damaged. Try again.' }
        $relative = $entry.FullName.Replace('/', [IO.Path]::DirectorySeparatorChar)
        if ([IO.Path]::IsPathRooted($relative)) { Fail 'The Form download was damaged. Try again.' }
        $target = [IO.Path]::GetFullPath([IO.Path]::Combine($unpackedFull, $relative))
        if (-not $target.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
          Fail 'The Form download was damaged. Try again.'
        }
      }
    } finally {
      $zip.Dispose()
    }
  } catch {
    if ($_.Exception.Message -like 'The Form download was damaged*') { throw }
    Fail 'The Form download was damaged. Try again.'
  }

  New-Item -ItemType Directory -Path $staging -Force | Out-Null
  try {
    Expand-Archive -LiteralPath $zipPath -DestinationPath $staging -Force -ErrorAction Stop
  } catch {
    Fail 'The Form download was damaged. Try again.'
  }

  $topEntries = @(Get-ChildItem -LiteralPath $staging -Force)
  if ($topEntries.Count -ne 1 -or -not $topEntries[0].PSIsContainer) {
    Fail 'The Form download was damaged. Try again.'
  }
  $sourceRoot = $topEntries[0].FullName
  $packageFile = Join-Path $sourceRoot 'package.json'
  $package = $null
  try {
    $package = Get-Content -LiteralPath $packageFile -Raw | ConvertFrom-Json
  } catch {
    Fail 'The Form download was damaged. Try again.'
  }
  if ($null -eq $package -or -not ($package.PSObject.Properties.Name -contains 'name') -or $package.name -ne 'form') {
    Fail 'The Form download was damaged. Try again.'
  }

  Assert-SafeDestination $destination
  $backup = $null
  if (Test-Path -LiteralPath $destination) {
    $backup = Join-Path $homeDir ('.form-backup-' + [Guid]::NewGuid().ToString('N'))
    try {
      Move-Item -LiteralPath $destination -Destination $backup -ErrorAction Stop
    } catch {
      Fail "Form couldn't be updated. Close anything using $destination, then try again."
    }
  }
  try {
    Move-Item -LiteralPath $sourceRoot -Destination $destination -ErrorAction Stop
  } catch {
    if ($null -ne $backup) {
      try {
        Move-Item -LiteralPath $backup -Destination $destination -ErrorAction Stop
      } catch {
        Fail "Form couldn't be updated. Your earlier copy is saved at $backup."
      }
    }
    Fail "Form couldn't be copied to $destination. Nothing was changed."
  }
  Write-Host "[ok] Downloaded Form to $destination"
  $nodeArgs = @((Join-Path $destination 'bin\form.js'), 'setup') + $setupArgs.ToArray()
  try {
    & node @nodeArgs
    if ($LASTEXITCODE -ne 0) { Fail "Form setup failed (exit $LASTEXITCODE)." }
  } catch {
    if ($null -ne $backup) {
      try {
        Move-Item -LiteralPath $destination -Destination $sourceRoot -ErrorAction Stop
        Move-Item -LiteralPath $backup -Destination $destination -ErrorAction Stop
      } catch {
        Fail "Setup failed. Your earlier copy is saved at $backup."
      }
    }
    throw
  }
  if ($null -ne $backup) {
    Remove-Item -LiteralPath $backup -Recurse -Force -ErrorAction SilentlyContinue
  }
} catch {
  [Console]::Error.WriteLine("x $($_.Exception.Message)")
  $exitCode = 1
} finally {
  if ($null -ne $staging -and (Test-Path -LiteralPath $staging)) {
    Remove-Item -LiteralPath $staging -Recurse -Force -ErrorAction SilentlyContinue
  }
  if ($null -ne $tempRoot -and (Test-Path -LiteralPath $tempRoot)) {
    Remove-Item -LiteralPath $tempRoot -Recurse -Force -ErrorAction SilentlyContinue
  }
}

exit $exitCode
