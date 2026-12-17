#Requires -Version 7.0
<#
    e621 downloader module.

        Import-Module .\E621.psm1
        Get-E6 -Artist srvn
        Get-E6 -Tag 'otter rating:s -comic'
        Get-E6 -Pool 12345
        Get-E6 -Favorites your_username
        Get-E6 -Set my_set

    Downloads land under the folder this module lives in, one folder per category:
        F-e6-tch\
            E621.psm1                       <- this file
            Artist\<artist>\
            Tag\<query>\
            Pool\<id> - <name>\
            Favorites\<user>\
            Set\<set>\

    The Get-E621*.ps1 scripts in each category folder are thin wrappers around Get-E6.

    Credentials: set E621_USERNAME and E621_API_KEY (best: the key stays out of your command
    history), or pass -Username with -ApiKey as a SecureString, e.g.
        Get-E6 -Artist x -Username me -ApiKey (Read-Host 'API key' -AsSecureString)
    A plain-text -ApiKey still works, with a warning.

    Don't run this module and the F-e6-tch app on the same folder at the same time: both
    rewrite its _posts.json.
#>

Set-StrictMode -Version Latest

$script:ModuleRoot = $PSScriptRoot

# Post ids removed in the F-e6-tch app (its record.json); Get-E6 skips them.
$script:RemovedIds = [System.Collections.Generic.HashSet[long]]::new()

function Get-E6DefaultRecordPath {
    # Where the F-e6-tch app keeps record.json (its user data folder).
    if ($IsWindows) { return Join-Path $env:APPDATA 'F-e6-tch/record.json' }
    if ($IsMacOS) { return Join-Path $HOME 'Library/Application Support/F-e6-tch/record.json' }
    $config = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $HOME '.config' }
    return Join-Path $config 'F-e6-tch/record.json'
}

function Read-E6RemovedIds {
    # The ids under "removed" in record.json; none if the file is missing or unreadable.
    param([string]$Path)
    $set = [System.Collections.Generic.HashSet[long]]::new()
    if (-not $Path -or -not (Test-Path -LiteralPath $Path)) { return , $set }
    try {
        $record = Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json -AsHashtable
        if ($record -and $record['removed'] -is [System.Collections.IDictionary]) {
            foreach ($k in $record['removed'].Keys) { $id = 0L; if ([long]::TryParse("$k", [ref]$id) -and $id -gt 0) { $null = $set.Add($id) } }
        }
    }
    catch { Write-Warning "Couldn't read $Path ($($_.Exception.Message)); not skipping removed posts." }
    return , $set
}

$script:Retryable = 429, 500, 502, 503, 504, 520, 521, 522, 524
$script:BadNameChars = [char[]]'<>:"/\|?*' + [IO.Path]::GetInvalidFileNameChars()
# Windows device names, reserved even with an extension (con.txt); same rule as the app.
$script:DeviceName = '^(?i)(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$'

function New-E621Session {
    [CmdletBinding()]
    [OutputType('E621.Session')]
    param(
        [string]$Username,
        # A SecureString (Read-Host -AsSecureString), or plain text with a warning.
        [object]$ApiKey,
        [ValidateRange(1, 10)][int]$MaxRetries = 4,
        # How long one request may take before it's given up (and retried).
        [ValidateRange(5, 3600)][int]$TimeoutSec = 60
    )
    if (-not $Username) { $Username = $env:E621_USERNAME }
    if ($ApiKey -is [securestring]) { $ApiKey = [System.Net.NetworkCredential]::new('', $ApiKey).Password }
    elseif ($ApiKey) {
        $ApiKey = [string]$ApiKey
        Write-Warning 'An API key typed as plain text stays in your command history. Set $env:E621_API_KEY instead, or pass -ApiKey (Read-Host ''API key'' -AsSecureString).'
    }
    if (-not $ApiKey) { $ApiKey = $env:E621_API_KEY }

    $headers = @{}
    if ($Username -and $ApiKey) {
        $pair = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("${Username}:${ApiKey}"))
        $headers['Authorization'] = "Basic $pair"
    }
    elseif ($Username -or $ApiKey) {
        Write-Warning 'Both a username and an API key are needed to log in; continuing anonymously.'
    }

    $who = if ($Username) { $Username } else { 'anonymous' }
    [pscustomobject]@{
        PSTypeName = 'E621.Session'
        Username   = $Username
        LoggedIn   = [bool]$headers.Count
        Headers    = $headers
        UserAgent  = "Get-E621/2.0 (by $who on e621)"
        MaxRetries = $MaxRetries
        TimeoutSec = $TimeoutSec
        LastApi    = [datetime]::MinValue
    }
}

function ConvertTo-E621SafeName {
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)][string]$Name, [int]$MaxLength = 120)
    $clean = -join ($Name.ToCharArray() | ForEach-Object { if ($_ -in $script:BadNameChars) { '_' } else { $_ } })
    $clean = $clean.Trim().TrimEnd('.', ' ')
    if ($clean.Length -gt $MaxLength) { $clean = $clean.Substring(0, $MaxLength).TrimEnd('.', ' ') }
    # Underscore right after the device part: con -> con_, con.txt -> con_.txt
    $clean = $clean -replace $script:DeviceName, '$1_$2'
    if (-not $clean) { $clean = '_' }
    $clean
}

function Invoke-E621Retry {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][PSTypeName('E621.Session')]$Session,
        [Parameter(Mandatory)][string]$What,
        [Parameter(Mandatory)][scriptblock]$Action
    )
    for ($attempt = 1; ; $attempt++) {
        try {
            return & $Action
        }
        catch {
            $status = $null
            if ($_.Exception.PSObject.Properties['Response'] -and $_.Exception.Response) {
                $status = [int]$_.Exception.Response.StatusCode
            }
            $isNetwork = -not $status
            if ($attempt -ge $Session.MaxRetries -or (-not $isNetwork -and $status -notin $script:Retryable)) { throw }
            $wait = [math]::Pow(2, $attempt)
            Write-Warning "$What failed ($(if ($status) { "HTTP $status" } else { 'network error' })). Retry $attempt/$($Session.MaxRetries - 1) in ${wait}s..."
            Start-Sleep -Seconds $wait
        }
    }
}

function Get-E621TimeoutArgs {
    <# -TimeoutSec only limits connecting on PowerShell 7.4 and later; there,
       -OperationTimeoutSeconds limits a request that stops sending. #>
    param([int]$Seconds)
    $a = @{ TimeoutSec = $Seconds }
    if ((Get-Command Invoke-WebRequest).Parameters.ContainsKey('OperationTimeoutSeconds')) { $a['OperationTimeoutSeconds'] = $Seconds }
    $a
}

function Invoke-E621Api {
    <# Calls an e621 JSON endpoint, holding to 1 request per second. #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][PSTypeName('E621.Session')]$Session,
        [Parameter(Mandatory)][string]$Path,
        [hashtable]$Query = @{}
    )
    $qs = ($Query.GetEnumerator() | Where-Object { $null -ne $_.Value -and "$($_.Value)" -ne '' } | ForEach-Object {
            "$([uri]::EscapeDataString($_.Key))=$([uri]::EscapeDataString([string]$_.Value))"
        }) -join '&'
    $uri = "https://e621.net/$Path" + $(if ($qs) { "?$qs" })

    $since = ([datetime]::UtcNow - $Session.LastApi).TotalMilliseconds
    if ($since -lt 1000) { Start-Sleep -Milliseconds ([int](1000 - $since)) }

    try {
        Invoke-E621Retry -Session $Session -What "API call $Path" -Action {
            $t = Get-E621TimeoutArgs $Session.TimeoutSec
            Invoke-RestMethod -Uri $uri -Headers $Session.Headers -UserAgent $Session.UserAgent @t
        }
    }
    finally {
        $Session.LastApi = [datetime]::UtcNow
    }
}

function ConvertTo-E621List {
    <# Normalises a list response: bare [ ... ] (current API) or { "<key>": [ ... ] } (older API). #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param($Response, [Parameter(Mandatory)][string]$Key)
    if ($null -eq $Response) { return , @() }
    if ($Response -is [pscustomobject] -and $Response.PSObject.Properties[$Key]) { return , @($Response.$Key) }
    , @($Response)
}

function Get-E621Post {
    <# Returns every post matching a tag query, newest first, paging by ID. MaxPosts 0 = no limit. #>
    [CmdletBinding()]
    [OutputType([object[]])]
    param(
        [Parameter(Mandatory)][PSTypeName('E621.Session')]$Session,
        [Parameter(Mandatory)][string]$Tags,
        [ValidateRange(0, [int]::MaxValue)][int]$MaxPosts = 0
    )
    Write-Host "Searching e621 for '$Tags'..." -ForegroundColor Cyan
    $posts = [System.Collections.Generic.List[object]]::new()
    $beforeId = $null

    do {
        $q = @{ limit = 320; tags = $Tags }
        if ($beforeId) { $q.page = "b$beforeId" }
        $response = Invoke-E621Api -Session $Session -Path 'posts.json' -Query $q
        $batch = ConvertTo-E621List -Response $response -Key 'posts'

        if ($batch.Count -gt 0 -and ($batch[0] -isnot [pscustomobject] -or -not $batch[0].PSObject.Properties['id'])) {
            $detail = if ($response -is [string]) { $response.Substring(0, [math]::Min(500, $response.Length)) }
            else { $response | ConvertTo-Json -Depth 4 -Compress | ForEach-Object { $_.Substring(0, [math]::Min(500, $_.Length)) } }
            throw "e621 did not return a post list. Response was:`n$detail"
        }

        if ($batch.Count -gt 0) {
            $posts.AddRange([object[]]$batch)
            $beforeId = ($batch.id | Measure-Object -Minimum).Minimum
            Write-Host "  found $($posts.Count) posts so far"
            if ($MaxPosts -and $posts.Count -ge $MaxPosts) {
                Write-Warning "Stopped at $MaxPosts posts (-MaxPosts). Narrow the search, or raise -MaxPosts (0 = no limit)."
                return , $posts.GetRange(0, $MaxPosts).ToArray()
            }
        }
    } while ($batch.Count -gt 0)

    , $posts.ToArray()
}

function Get-E621Value {
    <# Follows a property path (files, meta, ext) and returns $null where any step is missing,
       which strict mode would otherwise turn into an error. #>
    [CmdletBinding()]
    param($Object, [Parameter(Mandatory)][string[]]$Path)
    $cur = $Object
    foreach ($name in $Path) {
        if ($null -eq $cur -or $cur -isnot [pscustomobject] -or -not $cur.PSObject.Properties[$name]) { return $null }
        $cur = $cur.$name
    }
    $cur
}

function Get-E621FileInfo {
    <# Pulls ext / md5 / url out of a post in either API format. Files only come from e621's
       own server: any other address is dropped (the post then counts as having no file). #>
    [CmdletBinding()]
    [OutputType([pscustomobject])]
    param([Parameter(Mandatory)]$Post)
    $info = if (Get-E621Value $Post 'files') {
        [pscustomobject]@{
            Ext = Get-E621Value $Post 'files', 'meta', 'ext'
            Md5 = Get-E621Value $Post 'files', 'meta', 'md5'
            Url = Get-E621Value $Post 'files', 'original', 'url'
        }
    }
    else {
        [pscustomobject]@{
            Ext = Get-E621Value $Post 'file', 'ext'
            Md5 = Get-E621Value $Post 'file', 'md5'
            Url = Get-E621Value $Post 'file', 'url'
        }
    }
    if ($info.Url -and -not ([string]$info.Url).StartsWith('https://static1.e621.net/', [StringComparison]::Ordinal)) { $info.Url = $null }
    $info
}

function Save-E621Post {
    <#
        Downloads posts into a folder. Skips files already there, verifies MD5,
        writes _posts.json, prints a summary.
        -FileName is a scriptblock given ($post, $index) returning the base name (no extension);
        default is the post ID.
    #>
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)][PSTypeName('E621.Session')]$Session,
        [Parameter(Mandatory)][AllowEmptyCollection()][object[]]$Posts,
        [Parameter(Mandatory)][string]$Folder,
        [string]$Label = 'e621',
        [scriptblock]$FileName = { param($p, $i) "$($p.id)" },
        [ValidateRange(0, 10000)][int]$DownloadDelayMs = 250
    )

    if ($Posts.Count -eq 0) {
        Write-Warning "Nothing found for $Label. Check the spelling against e621."
        return
    }

    $null = New-Item -ItemType Directory -Path $Folder -Force
    # Posts removed in the F-e6-tch app stay out (pool numbering keeps its gaps).
    $kept = @($Posts | Where-Object { -not $script:RemovedIds.Contains([long]$_.id) })
    if ($kept.Count) { Save-E621PostsJson -Folder $Folder -Posts $kept }

    $downloaded = 0; $skipped = 0; $removedSkipped = 0
    $noUrl = [System.Collections.Generic.List[long]]::new()
    $failed = [System.Collections.Generic.List[long]]::new()

    for ($i = 0; $i -lt $Posts.Count; $i++) {
        $post = $Posts[$i]
        if ($script:RemovedIds.Contains([long]$post.id)) {
            Write-Host "  Post $($post.id) skipped (removed in F-e6-tch)" -ForegroundColor DarkGray
            $removedSkipped++
            continue
        }
        $info = Get-E621FileInfo -Post $post
        $base = & $FileName $post $i
        # The extension comes from the API and ends up in a path: only plain ones are used.
        if ("$($info.Ext)" -notmatch '^[a-z0-9]{1,8}$') {
            $failed.Add($post.id)
            Write-Warning "Post $($post.id) skipped: unexpected file type '$($info.Ext)'"
            continue
        }
        $dest = Join-Path $Folder "$base.$($info.Ext)"

        Write-Progress -Activity "Downloading $Label" -Status "$($i + 1) / $($Posts.Count)  (post $($post.id))" `
            -PercentComplete ([int](100 * ($i + 1) / $Posts.Count))

        if (Test-Path -LiteralPath $dest) { $skipped++; continue }
        if (-not $info.Url) { $noUrl.Add($post.id); continue }

        $tmp = "$dest.part"
        try {
            Invoke-E621Retry -Session $Session -What "Download of post $($post.id)" -Action {
                # Big videos take a while: the time limit here is ten times the API's.
                $t = Get-E621TimeoutArgs ($Session.TimeoutSec * 10)
                Invoke-WebRequest -Uri $info.Url -OutFile $tmp -UserAgent $Session.UserAgent @t
            }
            $hash = (Get-FileHash -LiteralPath $tmp -Algorithm MD5).Hash
            if ($info.Md5 -and $hash -ne $info.Md5.ToUpperInvariant()) {
                throw "MD5 mismatch (expected $($info.Md5), got $hash)"
            }
            Move-Item -LiteralPath $tmp -Destination $dest -Force
            $downloaded++
        }
        catch {
            Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue
            $failed.Add($post.id)
            Write-Warning "Post $($post.id) failed: $($_.Exception.Message)"
        }

        if ($DownloadDelayMs) { Start-Sleep -Milliseconds $DownloadDelayMs }
    }

    Write-Progress -Activity "Downloading $Label" -Completed

    Write-Host ''
    Write-Host "Done: $Folder" -ForegroundColor Green
    Write-Host "  Posts found:       $($Posts.Count)"
    Write-Host "  Downloaded:        $downloaded"
    Write-Host "  Already present:   $skipped"
    if ($removedSkipped) { Write-Host "  Removed in app:    $removedSkipped  (skipped)" -ForegroundColor DarkGray }
    if ($noUrl.Count) {
        $why = if ($Session.LoggedIn) { 'hidden or deleted' } else { 'hidden from anonymous users; log in to get them' }
        Write-Host "  No file URL:       $($noUrl.Count)  ($why)" -ForegroundColor Yellow
    }
    if ($failed.Count) {
        Write-Host "  Failed:            $($failed.Count)  ($($failed -join ', '))  - re-run to retry" -ForegroundColor Red
    }
}

function Save-E621PostsJson {
    <#
        Merges posts into the folder's _posts.json (new copies replace old ones, posts only in
        the old file are kept, as the app does) and writes it through a temp file, so an
        interrupted run never leaves it truncated.
    #>
    [CmdletBinding()]
    param([Parameter(Mandatory)][string]$Folder, [Parameter(Mandatory)][object[]]$Posts)
    $file = Join-Path $Folder '_posts.json'
    $seen = [System.Collections.Generic.HashSet[long]]::new()
    $list = [System.Collections.Generic.List[object]]::new()
    foreach ($p in $Posts) { if ($seen.Add([long]$p.id)) { $list.Add($p) } }
    if (Test-Path -LiteralPath $file) {
        try {
            $old = @(Get-Content -LiteralPath $file -Raw -Encoding utf8 | ConvertFrom-Json -Depth 64)
            # Translation notes the app saved stay with a post whose newer copy has none.
            $oldById = @{}
            foreach ($o in $old) { if ($o -is [pscustomobject] -and $o.PSObject.Properties['id'] -and $o.PSObject.Properties['_notes']) { $oldById[[long]$o.id] = $o._notes } }
            foreach ($p in $list) {
                if ($oldById.ContainsKey([long]$p.id) -and -not $p.PSObject.Properties['_notes']) { $p | Add-Member -NotePropertyName '_notes' -NotePropertyValue $oldById[[long]$p.id] }
            }
            $extra = @($old | Where-Object { $_ -is [pscustomobject] -and $_.PSObject.Properties['id'] -and -not $seen.Contains([long]$_.id) } |
                Sort-Object { [long]$_.id } -Descending)
            if ($extra.Count) { $list.AddRange([object[]]$extra) }
        }
        catch {
            # Kept beside it, so nothing is lost when the old file was damaged rather than empty.
            $bak = "$file.$(Get-Date -Format 'yyyyMMdd-HHmmss').bak"
            Copy-Item -LiteralPath $file -Destination $bak -Force
            Write-Warning "Existing _posts.json in $Folder could not be read; it was copied to $(Split-Path $bak -Leaf) and will be replaced. ($($_.Exception.Message))"
        }
    }
    $tmp = "$file.$PID.tmp"
    try {
        ConvertTo-Json -InputObject $list.ToArray() -Depth 12 | Set-Content -LiteralPath $tmp -Encoding utf8
        Move-Item -LiteralPath $tmp -Destination $file -Force
    }
    finally {
        Remove-Item -LiteralPath $tmp -ErrorAction SilentlyContinue
    }
}

function Join-E621Tags {
    <# Joins a base query with optional extra filter tags. #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)][string]$Base, [string[]]$Extra)
    (@($Base) + @($Extra | Where-Object { $_ })) -join ' '
}

function ConvertTo-E621Tag {
    <# "Some Artist" -> some_artist #>
    [CmdletBinding()]
    [OutputType([string])]
    param([Parameter(Mandatory)][string]$Text)
    ($Text.Trim() -replace '\s+', '_').ToLowerInvariant()
}

function Save-E6Pool {
    [CmdletBinding()]
    param([PSTypeName('E621.Session')]$Session, [string]$Pool, [string[]]$ExtraTags, [string]$Root, [int]$DownloadDelayMs)

    $Pool = $Pool.Trim()
    if ($Pool -match '/pools/(\d+)') { $Pool = $Matches[1] }

    if ($Pool -match '^\d+$') {
        $found = ConvertTo-E621List -Key 'pools' -Response (
            Invoke-E621Api -Session $Session -Path 'pools.json' -Query @{ 'search[id]' = $Pool; limit = 1 })
    }
    else {
        $wanted = $Pool -replace '\s+', '_'
        $found = ConvertTo-E621List -Key 'pools' -Response (
            Invoke-E621Api -Session $Session -Path 'pools.json' -Query @{ 'search[name_matches]' = $wanted; limit = 50 })
        $exact = @($found | Where-Object { (Get-E621Value $_ 'name') -ieq $wanted })
        if ($exact.Count -eq 1) { $found = $exact }
    }

    $found = @($found | Where-Object { $_ -and $_.PSObject.Properties['id'] })
    if ($found.Count -eq 0) { throw "No pool found matching '$Pool'." }
    if ($found.Count -gt 1) {
        $list = ($found | Select-Object -First 15 | ForEach-Object { "  $($_.id)  $($_.name -replace '_', ' ')" }) -join "`n"
        throw "Several pools match '$Pool'. Re-run with the ID:`n$list"
    }
    $info = $found[0]
    $poolName = $info.name -replace '_', ' '
    Write-Host "Pool $($info.id): $poolName" -ForegroundColor Cyan

    # Pool order. Field name differs between API versions, so check what is there.
    $order = $null
    foreach ($prop in 'post_ids', 'posts') {
        if ($info.PSObject.Properties[$prop] -and $info.$prop -and @($info.$prop)[0] -is [ValueType]) {
            $order = @($info.$prop); break
        }
    }

    $posts = Get-E621Post -Session $Session -Tags (Join-E621Tags "pool:$($info.id)" $ExtraTags)

    if ($order) {
        $rank = @{}
        for ($i = 0; $i -lt $order.Count; $i++) { if (-not $rank.ContainsKey([long]$order[$i])) { $rank[[long]$order[$i]] = $i } }
        $posts = @($posts | Sort-Object { if ($rank.ContainsKey([long]$_.id)) { $rank[[long]$_.id] } else { [int]::MaxValue } }, id)
    }
    elseif ($posts.Count) {
        Write-Warning 'Pool order not available from the API; numbering by post ID instead.'
        $posts = @($posts | Sort-Object id)
    }

    $width = [math]::Max(3, "$($posts.Count)".Length)
    $fileName = { param($p, $i) '{0}_{1}' -f ($i + 1).ToString("D$width"), $p.id }.GetNewClosure()

    Save-E621Post -Session $Session -Posts $posts -Label "pool $($info.id)" -FileName $fileName `
        -DownloadDelayMs $DownloadDelayMs -Folder (Join-Path $Root (ConvertTo-E621SafeName "$($info.id) - $poolName"))
}

function Save-E6Set {
    [CmdletBinding()]
    param([PSTypeName('E621.Session')]$Session, [string]$Set, [string[]]$ExtraTags, [string]$Root, [int]$DownloadDelayMs)

    $Set = $Set.Trim()
    if ($Set -match '/post_sets/(\d+)') { $Set = $Matches[1] }
    $folderName = $Set

    # Look up the set for a readable folder name; fall back to what was typed.
    try {
        $key = if ($Set -match '^\d+$') { 'search[id]' } else { 'search[shortname]' }
        $sets = ConvertTo-E621List -Key 'post_sets' -Response (
            Invoke-E621Api -Session $Session -Path 'post_sets.json' -Query @{ $key = $Set; limit = 1 })
        $info = $sets | Where-Object { $_ -and $_.PSObject.Properties['shortname'] } | Select-Object -First 1
        if ($info) {
            $Set = $info.shortname
            $folderName = $info.shortname
            Write-Host "Set $($info.id): $($info.name)" -ForegroundColor Cyan
        }
    }
    catch {
        Write-Verbose "Set lookup failed, searching set:$Set directly: $($_.Exception.Message)"
    }

    $posts = Get-E621Post -Session $Session -Tags (Join-E621Tags "set:$Set" $ExtraTags)
    Save-E621Post -Session $Session -Posts $posts -Label "set $Set" -DownloadDelayMs $DownloadDelayMs `
        -Folder (Join-Path $Root (ConvertTo-E621SafeName $folderName))
}

function Get-E6 {
    <#
    .SYNOPSIS
        Downloads e621 posts by artist, tag search, pool, favorites or set.

    .DESCRIPTION
        Every file (images, video, flash) is saved as <postid>.<ext>, checked against its MD5,
        and skipped on later runs if already there. Pools are numbered in pool order instead
        (001_<postid>.ext). Each folder also gets _posts.json with the raw post metadata.

        Output goes to <OutputRoot>\<Category>\<target>\. OutputRoot defaults to the folder
        this module is in.

        -Artist, -Pool, -Favorites and -Set take several values at once. -Tag is one search:
        its values are joined with spaces, so quote anything with -exclusions or > / < in it.

    .EXAMPLE
        Get-E6 -Artist srvn

    .EXAMPLE
        Get-E6 srvn, another_artist -ExtraTags 'rating:s'

    .EXAMPLE
        Get-E6 -Tag 'river_otter rating:s -comic' -Name 'otters safe'

    .EXAMPLE
        Get-E6 -Pool 12345, 'Some Comic Name'

    .EXAMPLE
        Get-E6 -Favorites your_username

    .EXAMPLE
        Get-E6 -Set https://e621.net/post_sets/12345

    .NOTES
        Posts you removed in the F-e6-tch app are skipped: Get-E6 reads the app's record.json
        (-RecordPath; pass '' to skip nothing).
    #>
    [CmdletBinding(DefaultParameterSetName = 'Artist')]
    param(
        [Parameter(Mandatory, ParameterSetName = 'Artist', Position = 0)]
        [string[]]$Artist,

        [Parameter(Mandatory, ParameterSetName = 'Tag')]
        [string[]]$Tag,

        [Parameter(Mandatory, ParameterSetName = 'Pool')]
        [string[]]$Pool,

        # A username, or '' for the logged-in account.
        [Parameter(Mandatory, ParameterSetName = 'Favorites')]
        [AllowEmptyString()]
        [string[]]$Favorites,

        [Parameter(Mandatory, ParameterSetName = 'Set')]
        [string[]]$Set,

        # Folder name for a tag search (defaults to the search itself).
        [Parameter(ParameterSetName = 'Tag')]
        [string]$Name,

        # Added to every search, e.g. 'rating:s','-animated'. Not used with -Tag (put them in the search).
        [string[]]$ExtraTags,

        [string]$OutputRoot = $script:ModuleRoot,

        # Put target folders straight in OutputRoot, without the Artist\, Pool\ ... level.
        [switch]$NoCategoryFolder,

        [string]$Username,
        # Best left out: set $env:E621_API_KEY. Or a SecureString (Read-Host -AsSecureString).
        [object]$ApiKey,

        [ValidateRange(0, 10000)][int]$DownloadDelayMs = 250,

        # Seconds one API request may take (a file download gets ten times as long).
        [ValidateRange(5, 3600)][int]$TimeoutSec = 60,

        # The F-e6-tch app's record.json: posts removed there are skipped. '' to skip nothing.
        [string]$RecordPath = (Get-E6DefaultRecordPath),

        # -Tag only: stop after this many posts (0 = no limit), so a broad search can't run away.
        [Parameter(ParameterSetName = 'Tag')]
        [ValidateRange(0, [int]::MaxValue)][int]$MaxPosts = 5000
    )

    $ErrorActionPreference = 'Stop'
    $category = $PSCmdlet.ParameterSetName
    $root = if ($NoCategoryFolder) { $OutputRoot } else { Join-Path $OutputRoot $category }
    $session = New-E621Session -Username $Username -ApiKey $ApiKey -TimeoutSec $TimeoutSec
    $script:RemovedIds = Read-E6RemovedIds -Path $RecordPath
    if ($script:RemovedIds.Count) { Write-Host "Skipping $($script:RemovedIds.Count) posts removed in F-e6-tch ($RecordPath)." -ForegroundColor DarkGray }

    # Build the list of targets first, so one bad target doesn't stop the rest.
    $targets = switch ($category) {
        'Artist' { foreach ($a in $Artist) { ConvertTo-E621Tag $a } }
        'Tag' { ((($Tag -join ' ').Trim() -split '\s+') -join ' ').ToLowerInvariant() }
        'Favorites' {
            foreach ($f in $Favorites) {
                $u = if ($f) { $f } else { $session.Username }
                if (-not $u) { throw 'No user given for -Favorites and not logged in. Pass a username, or log in.' }
                $u.Trim() -replace '\s+', '_'
            }
        }
        'Pool' { $Pool }
        'Set' { $Set }
    }
    $targets = @($targets)

    $failed = [System.Collections.Generic.List[string]]::new()
    foreach ($target in $targets) {
        try {
            switch ($category) {
                'Artist' {
                    $posts = Get-E621Post -Session $session -Tags (Join-E621Tags $target $ExtraTags)
                    Save-E621Post -Session $session -Posts $posts -Label $target -DownloadDelayMs $DownloadDelayMs `
                        -Folder (Join-Path $root (ConvertTo-E621SafeName $target))
                }
                'Tag' {
                    $folderName = if ($Name) { $Name } else { $target }
                    $posts = Get-E621Post -Session $session -Tags $target -MaxPosts $MaxPosts
                    Save-E621Post -Session $session -Posts $posts -Label $target -DownloadDelayMs $DownloadDelayMs `
                        -Folder (Join-Path $root (ConvertTo-E621SafeName $folderName))
                }
                'Favorites' {
                    $posts = Get-E621Post -Session $session -Tags (Join-E621Tags "fav:$target" $ExtraTags)
                    Save-E621Post -Session $session -Posts $posts -Label "favorites of $target" -DownloadDelayMs $DownloadDelayMs `
                        -Folder (Join-Path $root (ConvertTo-E621SafeName $target))
                }
                'Pool' {
                    Save-E6Pool -Session $session -Pool $target -ExtraTags $ExtraTags -Root $root -DownloadDelayMs $DownloadDelayMs
                }
                'Set' {
                    Save-E6Set -Session $session -Set $target -ExtraTags $ExtraTags -Root $root -DownloadDelayMs $DownloadDelayMs
                }
            }
        }
        catch {
            if ($targets.Count -eq 1) { throw }
            $failed.Add("$category $target")
            Write-Warning "$category $target failed: $($_.Exception.Message)"
        }
        if ($targets.Count -gt 1) { Write-Host '' }
    }
    if ($failed.Count) {
        Write-Host "Failed: $($failed -join '; ')" -ForegroundColor Red
    }
}

Export-ModuleMember -Function Get-E6
