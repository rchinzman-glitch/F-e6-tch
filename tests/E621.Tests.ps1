#Requires -Version 7.0
#Requires -Modules @{ ModuleName = 'Pester'; ModuleVersion = '5.0' }
<#
    Tests for E621.psm1, with e621 mocked (nothing goes online, no real waits):
        Invoke-Pester -Path tests
#>

BeforeDiscovery {
    # InModuleScope below needs the module loaded while the tests are being found.
    Import-Module (Join-Path $PSScriptRoot '..' 'E621.psm1') -Force
}
BeforeAll {
    Import-Module (Join-Path $PSScriptRoot '..' 'E621.psm1') -Force
}

Describe 'E621.psm1' {
    InModuleScope E621 {
        BeforeAll {
            # A tiny PNG per post id; its MD5 is what the post says, so downloads check out.
            $script:png = [Convert]::FromBase64String('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==')
            function Get-TestBytes([long]$Id) { [byte[]]($script:png + [Text.Encoding]::ASCII.GetBytes("$Id")) }
            function Get-TestMd5([long]$Id) {
                $md5 = [Security.Cryptography.MD5]::Create()
                ([BitConverter]::ToString($md5.ComputeHash((Get-TestBytes $Id))) -replace '-').ToLowerInvariant()
            }
            function New-TestPost([long]$Id) {
                $m = Get-TestMd5 $Id
                [pscustomobject]@{ id = $Id; rating = 's'; file = [pscustomobject]@{ ext = 'png'; md5 = $m; url = "https://static1.e621.net/data/aa/bb/$m.png" } }
            }
            # Pages of posts.json: the given ids on the first page, then an empty one.
            function Set-TestPosts([long[]]$Ids, $Pools = @()) {
                $script:pages = [System.Collections.Generic.List[object]]::new()
                $script:apiCalls = [System.Collections.Generic.List[string]]::new()
                $script:poolsAnswer = $Pools
                $script:postsAnswer = @($Ids | Where-Object { $_ } | ForEach-Object { New-TestPost $_ })
            }
            Mock Start-Sleep { }
            Mock Write-Host { }
            Mock Write-Progress { }
            Mock Invoke-RestMethod {
                $script:apiCalls.Add([string]$Uri)
                if ($Uri -like '*pools.json*') { return , @($script:poolsAnswer) }
                if ($Uri -like '*page=b*') { return , @() }
                return , @($script:postsAnswer)
            }
            Mock Invoke-WebRequest {
                $id = [long]([regex]::Match((Split-Path $OutFile -Leaf), '(\d+)\.png\.part$').Groups[1].Value)
                [IO.File]::WriteAllBytes($OutFile, (Get-TestBytes $id))
            }
        }

        Context 'Folder layout' {
            It 'saves an artist under Artist\<artist>\<id>.<ext> with _posts.json' {
                Set-TestPosts 11, 12
                Get-E6 -Artist 'Some Artist' -OutputRoot $TestDrive -RecordPath '' -DownloadDelayMs 0
                $dir = Join-Path $TestDrive 'Artist' 'some_artist'
                (Get-ChildItem $dir -Filter *.png).Name | Sort-Object | Should -Be @('11.png', '12.png')
                $listed = Get-Content (Join-Path $dir '_posts.json') -Raw | ConvertFrom-Json
                @($listed.id) | Should -Be @(11, 12)
                Get-ChildItem $dir -Filter *.part | Should -BeNullOrEmpty
            }

            It 'names a tag search after -Name, and -NoCategoryFolder drops the category level' {
                Set-TestPosts 21
                Get-E6 -Tag 'wolf rating:s' -Name 'Wolves: safe?' -OutputRoot $TestDrive -NoCategoryFolder -RecordPath '' -DownloadDelayMs 0
                Test-Path (Join-Path $TestDrive 'Wolves_ safe_' '21.png') | Should -BeTrue
            }

            It 'numbers pool files in pool order with at least three digits' {
                Set-TestPosts 31, 32, 33 -Pools @([pscustomobject]@{ id = 77; name = 'My_Comic'; post_ids = @(33, 31, 32) })
                Get-E6 -Pool 77 -OutputRoot $TestDrive -RecordPath '' -DownloadDelayMs 0
                $dir = Join-Path $TestDrive 'Pool' '77 - My Comic'
                (Get-ChildItem $dir -Filter *.png).Name | Sort-Object | Should -Be @('001_33.png', '002_31.png', '003_32.png')
            }

            It 'keeps Windows device names and bad characters out of folder names' {
                ConvertTo-E621SafeName 'con' | Should -Be 'con_'
                ConvertTo-E621SafeName 'aux.txt' | Should -Be 'aux_.txt'
                ConvertTo-E621SafeName 'a/b\c:d*e?' | Should -Be 'a_b_c_d_e_'
                ConvertTo-E621SafeName 'dots...  ' | Should -Be 'dots'
                ConvertTo-E621SafeName '...' | Should -Be '_'
            }

            It 'skips a file already there, and drops a file that fails its MD5' {
                Set-TestPosts 41, 42
                $dir = Join-Path $TestDrive 'Artist' 'skipper'
                $null = New-Item -ItemType Directory $dir -Force
                [IO.File]::WriteAllBytes((Join-Path $dir '41.png'), [byte[]](1, 2, 3))
                $script:postsAnswer[1].file.md5 = 'f' * 32
                Get-E6 -Artist skipper -OutputRoot $TestDrive -RecordPath '' -DownloadDelayMs 0 -WarningAction SilentlyContinue
                [IO.File]::ReadAllBytes((Join-Path $dir '41.png')).Length | Should -Be 3
                Test-Path (Join-Path $dir '42.png') | Should -BeFalse
                Get-ChildItem $dir -Filter *.part | Should -BeNullOrEmpty
                Should -Invoke Invoke-WebRequest -Times 1 -Exactly
            }

            It 'only downloads from e621''s own file server' {
                $p = New-TestPost 51
                $p.file.url = 'https://evil.example/data/x.png'
                (Get-E621FileInfo -Post $p).Url | Should -BeNullOrEmpty
                (Get-E621FileInfo -Post (New-TestPost 52)).Url | Should -BeLike 'https://static1.e621.net/*'
            }
        }

        Context 'RecordPath (posts removed in the app)' {
            It 'skips posts listed as removed in record.json' {
                Set-TestPosts 61, 62, 63
                $rec = Join-Path $TestDrive 'record.json'
                '{"saved":{},"removed":{"62":{"at":1}}}' | Set-Content $rec
                Get-E6 -Artist rec_test -OutputRoot $TestDrive -RecordPath $rec -DownloadDelayMs 0
                $dir = Join-Path $TestDrive 'Artist' 'rec_test'
                (Get-ChildItem $dir -Filter *.png).Name | Sort-Object | Should -Be @('61.png', '63.png')
                @((Get-Content (Join-Path $dir '_posts.json') -Raw | ConvertFrom-Json).id) | Should -Not -Contain 62
            }

            It 'skips nothing with an empty -RecordPath' {
                Set-TestPosts 71, 72
                Get-E6 -Artist rec_none -OutputRoot $TestDrive -RecordPath '' -DownloadDelayMs 0
                (Get-ChildItem (Join-Path $TestDrive 'Artist' 'rec_none') -Filter *.png).Count | Should -Be 2
            }

            It 'warns and skips nothing when record.json can''t be read' {
                $rec = Join-Path $TestDrive 'broken.json'
                '{ not json' | Set-Content $rec
                $all = @(Read-E6RemovedIds -Path $rec 3>&1)
                $warn = @($all | Where-Object { $_ -is [System.Management.Automation.WarningRecord] })
                $ids = $all | Where-Object { $_ -is [System.Collections.Generic.HashSet[long]] }
                $ids.Count | Should -Be 0
                "$warn" | Should -BeLike "*Couldn't read*"
            }

            It 'reads only real post ids (whole numbers above 0)' {
                $rec = Join-Path $TestDrive 'mixed.json'
                '{"removed":{"5":1,"x":1,"-7":1,"99999999999":1}}' | Set-Content $rec
                $ids = Read-E6RemovedIds -Path $rec
                @($ids | Sort-Object) | Should -Be @(5, 99999999999)
            }
        }

        Context 'Request spacing' {
            It 'waits out the rest of a second between API calls' {
                Set-TestPosts
                $s = New-E621Session
                $s.LastApi = [datetime]::UtcNow
                $null = Invoke-E621Api -Session $s -Path 'posts.json'
                Should -Invoke Start-Sleep -Times 1 -Exactly -ParameterFilter { $Milliseconds -gt 800 -and $Milliseconds -le 1000 }
            }

            It 'does not wait when the last call was over a second ago' {
                Set-TestPosts
                $s = New-E621Session
                $s.LastApi = [datetime]::UtcNow.AddSeconds(-5)
                $null = Invoke-E621Api -Session $s -Path 'posts.json'
                Should -Invoke Start-Sleep -Times 0 -Exactly
            }

            It 'sends the User-Agent, and the key only as a sign-in header' {
                Set-TestPosts
                $s = New-E621Session -Username tester -ApiKey (ConvertTo-SecureString 'AbCdEf123' -AsPlainText -Force)
                $s.UserAgent | Should -Be 'Get-E621/2.0 (by tester on e621)'
                $s.Headers.Authorization | Should -Be ('Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('tester:AbCdEf123')))
                $null = Invoke-E621Api -Session $s -Path 'posts.json' -Query @{ tags = 'wolf' }
                Should -Invoke Invoke-RestMethod -ParameterFilter { $UserAgent -eq 'Get-E621/2.0 (by tester on e621)' -and $Uri -notlike '*AbCdEf*' }
            }
        }

        Context 'API key' {
            It 'warns about a key typed as plain text' {
                $out = @(New-E621Session -Username tester -ApiKey 'AbCdEf123' 3>&1)
                @($out | Where-Object { $_ -is [System.Management.Automation.WarningRecord] }) -join ' ' | Should -BeLike '*plain text stays in your command history*'
                ($out | Where-Object { $_.PSObject.TypeNames -contains 'E621.Session' }).LoggedIn | Should -BeTrue
            }

            It 'takes a SecureString without a warning' {
                $out = @(New-E621Session -Username tester -ApiKey (ConvertTo-SecureString 'AbCdEf123' -AsPlainText -Force) 3>&1)
                @($out | Where-Object { $_ -is [System.Management.Automation.WarningRecord] }).Count | Should -Be 0
                $out[0].Headers.Authorization | Should -Be ('Basic ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('tester:AbCdEf123')))
            }
        }

        Context 'Retries' {
            BeforeAll {
                function New-HttpError([int]$Status) {
                    [Microsoft.PowerShell.Commands.HttpResponseException]::new("HTTP $Status", [System.Net.Http.HttpResponseMessage]::new($Status))
                }
            }

            It 'retries a 503, waiting 2 s then 4 s' {
                $script:n = 0
                Mock Invoke-RestMethod { $script:n++; if ($script:n -le 2) { throw (New-HttpError 503) }; , @() }
                $s = New-E621Session -MaxRetries 4
                $null = Invoke-E621Api -Session $s -Path 'posts.json' -WarningAction SilentlyContinue
                $script:n | Should -Be 3
                Should -Invoke Start-Sleep -Times 1 -Exactly -ParameterFilter { $Seconds -eq 2 }
                Should -Invoke Start-Sleep -Times 1 -Exactly -ParameterFilter { $Seconds -eq 4 }
            }

            It 'retries a network error (no HTTP status)' {
                $script:n = 0
                Mock Invoke-RestMethod { $script:n++; if ($script:n -eq 1) { throw [System.Net.Http.HttpRequestException]::new('connection reset') }; , @() }
                $null = Invoke-E621Api -Session (New-E621Session) -Path 'posts.json' -WarningAction SilentlyContinue
                $script:n | Should -Be 2
            }

            It 'does not retry a 404' {
                $script:n = 0
                Mock Invoke-RestMethod { $script:n++; throw (New-HttpError 404) }
                { Invoke-E621Api -Session (New-E621Session) -Path 'posts.json' } | Should -Throw
                $script:n | Should -Be 1
            }

            It 'gives up after MaxRetries tries' {
                $script:n = 0
                Mock Invoke-RestMethod { $script:n++; throw (New-HttpError 502) }
                { Invoke-E621Api -Session (New-E621Session -MaxRetries 3) -Path 'posts.json' -WarningAction SilentlyContinue } | Should -Throw
                $script:n | Should -Be 3
            }
        }
    }
}
