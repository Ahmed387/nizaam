# برنامج توقيع الفواتير الإلكترونية بالفلاشة (USB) — نظام إدارة الفروع
# Nizam ETA signing agent (migration 0326). Runs on a Windows PC where the company's signing token (USB) is plugged in.
# Every 15 seconds it asks the system for invoices waiting for the issuer's signature (mode agent-pull), signs each one
# with the token's certificate as CAdES-BES (detached, SHA-256, signing time + ESS signing-certificate-v2), and returns
# the signature (mode agent-push). The token's PIN is typed only in the token's own window on this PC — never sent.
# Windows PowerShell 5.1 (built into Windows 10 / 11). Nothing to install besides the token's driver.
param([switch]$Once, [switch]$ListCerts)
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Security
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$cfgPath = Join-Path $here "config.json"
if (-not (Test-Path $cfgPath)) {
  Write-Host "لم يتم العثور على config.json — انسخ الإعدادات من صفحة «الإصدار للمنظومة ← التوقيع» في النظام." -ForegroundColor Red
  exit 1
}
$cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
$server = [string]$cfg.server            # https://<project>.supabase.co/functions/v1/eta-issue
$token = [string]$cfg.token              # the agent token shown once in the settings
$thumb = [string]$cfg.certThumbprint     # optional: which certificate to use
$contentOid = if ($cfg.contentOid) { [string]$cfg.contentOid } else { "1.2.840.113549.1.7.5" }
$interval = if ($cfg.intervalSeconds) { [int]$cfg.intervalSeconds } else { 15 }

function Get-SigningCert {
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store("My", "CurrentUser")
  $store.Open("ReadOnly")
  try {
    $all = @($store.Certificates | Where-Object { $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date) })
    if ($thumb) { $all = @($all | Where-Object { $_.Thumbprint -eq $thumb.Replace(" ", "").ToUpper() }) }
    if ($all.Count -eq 0) { throw "لا توجد شهادة توقيع صالحة — تأكد أن الفلاشة متصلة وأن برنامج تشغيلها مثبت" }
    if ($all.Count -gt 1 -and -not $thumb) {
      $pref = @($all | Where-Object { $_.Issuer -match "Egypt Trust|MCDR|Fixed|ITIDA|EG" })
      if ($pref.Count -ge 1) { return $pref[0] }
    }
    return $all[0]
  } finally { $store.Close() }
}

# --- small DER helpers for the ESS signing-certificate-v2 attribute -------------------------------------------------------
function DerLen([int]$n) {
  if ($n -lt 128) { return ,([byte[]]@($n)) }
  if ($n -lt 256) { return ,([byte[]]@(0x81, $n)) }
  return ,([byte[]]@(0x82, [byte](($n -shr 8) -band 0xFF), [byte]($n -band 0xFF)))
}
function DerTlv([byte]$tag, [byte[]]$body) { return ,([byte[]]((,$tag) + (DerLen $body.Length) + $body)) }
function DerInt([byte[]]$bigEndian) {
  $b = $bigEndian
  while ($b.Length -gt 1 -and $b[0] -eq 0 -and $b[1] -lt 0x80) { $b = $b[1..($b.Length - 1)] }
  if ($b[0] -ge 0x80) { $b = [byte[]]((,[byte]0) + $b) }
  return DerTlv 0x02 $b
}
function Get-EssV2([System.Security.Cryptography.X509Certificates.X509Certificate2]$cert) {
  $hash = [System.Security.Cryptography.SHA256]::Create().ComputeHash($cert.RawData)
  $serial = $cert.GetSerialNumber(); [array]::Reverse($serial)            # little-endian → big-endian
  $generalNames = DerTlv 0x30 (DerTlv 0xA4 $cert.IssuerName.RawData)       # GeneralNames { directoryName [4] Name }
  $issuerSerial = DerTlv 0x30 ([byte[]]($generalNames + (DerInt $serial)))
  $certId = DerTlv 0x30 ([byte[]]((DerTlv 0x04 $hash) + $issuerSerial))   # ESSCertIDv2 (hashAlgorithm = sha256, default)
  return DerTlv 0x30 (DerTlv 0x30 $certId)                                 # SigningCertificateV2 { certs SEQUENCE OF }
}

function Sign-Text([string]$serialized, $cert) {
  $data = [Text.Encoding]::UTF8.GetBytes($serialized)
  $ci = New-Object System.Security.Cryptography.Pkcs.ContentInfo((New-Object System.Security.Cryptography.Oid($contentOid)), $data)
  $cms = New-Object System.Security.Cryptography.Pkcs.SignedCms($ci, $true)          # detached
  $signer = New-Object System.Security.Cryptography.Pkcs.CmsSigner($cert)
  $signer.DigestAlgorithm = New-Object System.Security.Cryptography.Oid("2.16.840.1.101.3.4.2.1")   # SHA-256
  $signer.IncludeOption = [System.Security.Cryptography.X509Certificates.X509IncludeOption]::EndCertOnly
  [void]$signer.SignedAttributes.Add((New-Object System.Security.Cryptography.Pkcs.Pkcs9SigningTime([DateTime]::UtcNow)))
  $ess = Get-EssV2 $cert
  [void]$signer.SignedAttributes.Add((New-Object System.Security.Cryptography.AsnEncodedData("1.2.840.113549.1.9.16.2.47", $ess)))
  $cms.ComputeSignature($signer, $false)    # $false: the token may show its PIN window
  return [Convert]::ToBase64String($cms.Encode())
}

function Call([hashtable]$body) {
  $json = $body | ConvertTo-Json -Compress -Depth 5
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  return Invoke-RestMethod -Uri $server -Method Post -Body $bytes -ContentType "application/json; charset=utf-8" -Headers @{ "x-agent-token" = $token } -TimeoutSec 60
}

if ($ListCerts) {
  $store = New-Object System.Security.Cryptography.X509Certificates.X509Store("My", "CurrentUser"); $store.Open("ReadOnly")
  $store.Certificates | Where-Object { $_.HasPrivateKey } | Format-Table Subject, Issuer, NotAfter, Thumbprint -AutoSize
  $store.Close(); exit 0
}

Write-Host "برنامج التوقيع يعمل — اتركه مفتوحاً والفلاشة متصلة. (Ctrl+C للإيقاف)" -ForegroundColor Green
while ($true) {
  try {
    $res = Call @{ mode = "agent-pull" }
    $items = @($res.items)
    if ($items.Count -gt 0) {
      $cert = Get-SigningCert
      foreach ($it in $items) {
        try {
          $sig = Sign-Text ([string]$it.serialized) $cert
          [void](Call @{ mode = "agent-push"; id = [string]$it.id; signature = $sig })
          Write-Host ("{0}  وُقّعت {1}" -f (Get-Date -Format "HH:mm:ss"), $it.number) -ForegroundColor Cyan
        } catch {
          $msg = $_.Exception.Message
          [void](Call @{ mode = "agent-push"; id = [string]$it.id; error = $msg })
          Write-Host ("{0}  تعذّر توقيع {1}: {2}" -f (Get-Date -Format "HH:mm:ss"), $it.number, $msg) -ForegroundColor Yellow
        }
      }
    }
  } catch {
    Write-Host ("{0}  {1}" -f (Get-Date -Format "HH:mm:ss"), $_.Exception.Message) -ForegroundColor Yellow
  }
  if ($Once) { break }
  Start-Sleep -Seconds $interval
}
