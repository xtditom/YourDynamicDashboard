# CPU time and GPU load of one browser while it is left alone, for
# tests/run-perf.js. Only the processes of the browser under test are counted:
# the one started, any whose command line names its profile directory
# (YDD_MATCH) and their children. Windows only.
param([int]$RootPid, [int]$Seconds = 60, [int]$Interval = 5)

$ErrorActionPreference = "Stop"
$match = $env:YDD_MATCH

function Get-Tree {
  $all = Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId,
    CommandLine, KernelModeTime, UserModeTime
  $ids = @{}
  foreach ($process in $all) {
    $named = $match -and $process.CommandLine -and
      $process.CommandLine.Contains($match)
    if ([int]$process.ProcessId -eq $RootPid -or $named) {
      $ids[[int]$process.ProcessId] = $true
    }
  }
  do {
    $added = $false
    foreach ($process in $all) {
      if (-not $ids.ContainsKey([int]$process.ProcessId) -and
        $ids.ContainsKey([int]$process.ParentProcessId)) {
        $ids[[int]$process.ProcessId] = $true
        $added = $true
      }
    }
  } while ($added)
  # This script and what it starts are not part of the browser.
  $ids.Remove($PID)
  $times = @{}
  foreach ($process in $all) {
    if ($ids.ContainsKey([int]$process.ProcessId)) {
      $times[[int]$process.ProcessId] =
        ($process.KernelModeTime + $process.UserModeTime) / 1e7
    }
  }
  return $times
}

$start = Get-Tree
$watch = [Diagnostics.Stopwatch]::StartNew()
# The whole machine's processor load is sampled too, to show how quiet it was.
$paths = "\GPU Engine(*)\Utilization Percentage",
  "\Processor(_Total)\% Processor Time"
$samples = Get-Counter $paths -SampleInterval $Interval -MaxSamples ([int]($Seconds / $Interval)) `
  -ErrorAction SilentlyContinue
$end = Get-Tree
$wall = $watch.Elapsed.TotalSeconds

$cpu = 0.0
foreach ($id in $end.Keys) {
  $before = if ($start.ContainsKey($id)) { $start[$id] } else { 0 }
  $cpu += $end[$id] - $before
}

$engines = @{}
$system = 0.0
foreach ($sample in $samples) {
  foreach ($counter in $sample.CounterSamples) {
    if ($counter.Path -like "*\processor(_total)\*") {
      $system += $counter.CookedValue
      continue
    }
    if ($counter.InstanceName -notmatch "^pid_(\d+)_.*engtype_(.*)$") { continue }
    $id = [int]$Matches[1]
    $engine = $Matches[2]
    if (-not ($end.ContainsKey($id) -or $start.ContainsKey($id))) { continue }
    $engines[$engine] += $counter.CookedValue
  }
}
$gpu = @{}
$total = 0.0
foreach ($engine in $engines.Keys) {
  $gpu[$engine] = $engines[$engine] / [Math]::Max(1, $samples.Count)
  $total += $gpu[$engine]
}

@{
  cpuSeconds = $cpu
  wallSeconds = $wall
  processes = $end.Count
  gpuSamples = $samples.Count
  gpu = $gpu
  gpuTotal = $total
  systemPercent = $system / [Math]::Max(1, $samples.Count)
} | ConvertTo-Json -Compress
# [tests/helpers/win-usage.ps1] YourDynamicDashboard V3.1.0 (Ditom Baroi Antu - 2025-27)
