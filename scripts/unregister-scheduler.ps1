$ErrorActionPreference = 'Stop'
foreach ($taskName in 'Offpeak', 'SpareWork') {
    if (Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue) {
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    }
}
Write-Output 'Planovanie Offpeak je vypnute.'
