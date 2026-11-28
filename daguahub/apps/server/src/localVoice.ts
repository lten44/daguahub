import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { writeFile, unlink } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { CATALOG_VOICE_PREFIX, listCatalogVoices, synthesizeWithIndexTts } from "./indexTts.js";

const voice = z.object({ id: z.string(), name: z.string(), language: z.string(), gender: z.string() });
export type LocalVoice = z.infer<typeof voice>;
const command = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
Add-Type -AssemblyName System.Speech
$request = Get-Content -LiteralPath $env:DAGUAHUB_VOICE_REQUEST -Raw -Encoding UTF8 | ConvertFrom-Json
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $oneCore = @()
  if (Test-Path -LiteralPath 'Registry::HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens') {
    $category = New-Object -ComObject SAPI.SpObjectTokenCategory
    $category.SetId('HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Speech_OneCore\Voices', $false)
    $oneCore = @($category.EnumerateTokens())
  }
  if ($request.action -eq 'voices') {
    $voices = @($synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object {
      @{ id=$_.VoiceInfo.Name; name=$_.VoiceInfo.Name; language=$_.VoiceInfo.Culture.Name; gender=$_.VoiceInfo.Gender.ToString() }
    })
    $voices += @($oneCore | ForEach-Object {
      @{ id=('onecore:' + $_.Id); name=$_.GetDescription();
        language=[System.Globalization.CultureInfo]::GetCultureInfo([Convert]::ToInt32(($_.GetAttribute('Language') -split ';')[0],16)).Name;
        gender=$_.GetAttribute('Gender') }
    })
    ConvertTo-Json -InputObject $voices -Compress
  } elseif ([string]$request.voice -like 'onecore:*') {
    $selected = @($oneCore | Where-Object { ('onecore:' + $_.Id) -eq $request.voice })
    if ($selected.Count -ne 1) { throw 'Selected OneCore voice unavailable' }
    $speaker = New-Object -ComObject SAPI.SpVoice
    $speaker.Voice = $selected[0]
    $speaker.Rate = [int]$request.rate
    $stream = New-Object -ComObject SAPI.SpFileStream
    $stream.Open([string]$request.output,3,$false)
    try { $speaker.AudioOutputStream = $stream; $speaker.Speak([string]$request.text,16) | Out-Null }
    finally { $stream.Close() }
  } else {
    $synth.SelectVoice([string]$request.voice)
    $synth.Rate = [int]$request.rate
    $synth.SetOutputToWaveFile([string]$request.output)
    $synth.Speak([string]$request.text)
  }
} finally { $synth.Dispose() }
`;

/** User text stays in JSON; it is never interpolated into shell code or SSML. */
async function invoke(root: string, request: Record<string, unknown>): Promise<string> {
  if (process.platform !== "win32") throw new Error("当前本地配音需要 Windows；也可上传角色录音。");
  const file = path.join(root, `voice-request-${randomUUID()}.json`);
  await writeFile(file, JSON.stringify(request), { encoding: "utf8", flag: "wx" });
  try {
    return await new Promise((resolve, reject) => {
      execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", command], {
        windowsHide: true, timeout: 180_000, maxBuffer: 1024 * 1024,
        env: { ...process.env, DAGUAHUB_VOICE_REQUEST: file }, encoding: "utf8",
      }, (error, stdout, stderr) => error ? reject(new Error(`本地声音服务失败：${stderr || error.message}`)) : resolve(stdout.trim()));
    });
  } finally { await unlink(file); }
}
export async function listLocalVoices(root: string): Promise<LocalVoice[]> {
  const windows = z.array(voice).parse(JSON.parse(await invoke(root, { action: "voices" })));
  const catalog = await listCatalogVoices(root).catch(() => []);
  return [...windows, ...catalog.map(({ reference: _reference, ...item }) => item)];
}
export async function synthesizeLocalVoice(root: string, voiceId: string, text: string, rate: number, output: string): Promise<void> {
  if (!text.trim() || text.length > 4000) throw new Error("配音文本为空或超过 4000 字。");
  if (voiceId.startsWith(CATALOG_VOICE_PREFIX)) {
    const item = (await listCatalogVoices(root)).find(entry => entry.id === voiceId);
    if (!item) throw new Error("所选音色文件不存在，请重新选择。");
    await synthesizeWithIndexTts(item.reference, text, output);
    return;
  }
  if (!(await listLocalVoices(root)).some(item => item.id === voiceId)) throw new Error("所选音色未安装，请重新选择或上传录音。");
  await invoke(root, { action: "speak", voice: voiceId, text, rate, output });
}
