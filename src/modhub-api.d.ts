// 自動產生：node scripts/api-types.cjs（來源 electron/preload.cjs），不要手改
// 參數型別都是 any：這裡只管「有沒有這個函式、最多幾個參數、對應哪個 IPC 頻道」
/* eslint-disable */
interface ModhubApi {
  lang(): any;
  /** i18n:names */
  i18nNames(): Promise<any>;
  /** state:get */
  getState(): Promise<any>;
  /** settings:save */
  saveSettings(patch?: any): Promise<any>;
  /** dialog:pickFolder */
  pickFolder(): Promise<any>;
  /** bg:pick */
  bgPick(): Promise<any>;
  /** log:renderer（不等回應） */
  logError(level?: any, msg?: any): void;
  /** diag:export */
  diagExport(): Promise<any>;
  /** diag:copy */
  diagCopy(): Promise<any>;
  /** diag:openLogs */
  diagOpenLogs(): Promise<any>;
  /** data:stashLocal */
  dataStashLocal(values?: any): Promise<any>;
  /** data:export */
  dataExport(): Promise<any>;
  /** data:importPick */
  dataImportPick(): Promise<any>;
  /** data:importApply */
  dataImportApply(sections?: any): Promise<any>;
  /** bg:clear */
  bgClear(): Promise<any>;
  /** bg:style */
  bgStyle(patch?: any): Promise<any>;
  /** mods:scan */
  scan(gameId?: any): Promise<any>;
  /** 事件 mods:changed；回傳取消訂閱的函式 */
  onModsChanged(cb: (payload: any) => void): () => void;
  /** 事件 mods:keysWarmed；回傳取消訂閱的函式 */
  onKeysWarmed(cb: (payload: any) => void): () => void;
  /** overlay:getHotkey */
  overlayGetHotkey(): Promise<any>;
  /** overlay:setHotkey */
  overlaySetHotkey(key?: any): Promise<any>;
  /** overlay:suspend */
  overlaySuspend(on?: any): Promise<any>;
  /** overlay:hide */
  overlayHide(): Promise<any>;
  /** overlay:setWide */
  overlaySetWide(on?: any): Promise<any>;
  /** overlay:sendKey */
  overlaySendKey(gameId?: any, raw?: any): Promise<any>;
  /** video:open */
  videoOpen(opts?: any): Promise<any>;
  /** video:type */
  videoType(): Promise<any>;
  /** video:hide */
  videoHide(): Promise<any>;
  /** video:close */
  videoClose(): Promise<any>;
  /** video:state */
  videoState(): Promise<any>;
  /** video:set */
  videoSet(patch?: any): Promise<any>;
  /** video:size */
  videoSize(size?: any): Promise<any>;
  /** video:lock */
  videoLock(on?: any): Promise<any>;
  /** video:control */
  videoControl(action?: any): Promise<any>;
  /** video:setHotkey */
  videoSetHotkey(name?: any, key?: any): Promise<any>;
  /** video:resetHotkeys */
  videoResetHotkeys(): Promise<any>;
  /** 事件 video:show；回傳取消訂閱的函式 */
  onVideoShow(cb: (payload: any) => void): () => void;
  /** 事件 video:state；回傳取消訂閱的函式 */
  onVideoState(cb: (payload: any) => void): () => void;
  /** 事件 video:hover；回傳取消訂閱的函式 */
  onVideoHover(cb: (payload: any) => void): () => void;
  /** 事件 video:note；回傳取消訂閱的函式 */
  onVideoNote(cb: (payload: any) => void): () => void;
  /** maps:list */
  mapsList(): Promise<any>;
  /** blueprint:sites */
  blueprintSites(): Promise<any>;
  /** blueprint:copied */
  blueprintCopied(): Promise<any>;
  /** mods:keys */
  modKeys(gameId?: any, modPath?: any): Promise<any>;
  /** eff:status */
  effStatus(opts?: any): Promise<any>;
  /** od:status */
  odStatus(): Promise<any>;
  /** od:run */
  odRun(): Promise<any>;
  /** od:rerun */
  odRerun(): Promise<any>;
  /** od:openLogs */
  odOpenLogs(): Promise<any>;
  /** daily:others */
  dailyOthers(id?: any): Promise<any>;
  /** 事件 app:warn；回傳取消訂閱的函式 */
  onAppWarn(cb: (payload: any) => void): () => void;
  /** 事件 daily:changed；回傳取消訂閱的函式 */
  onDailyChanged(cb: (payload: any) => void): () => void;
  /** 事件 daily:result；回傳取消訂閱的函式 */
  onDailyResult(cb: (payload: any) => void): () => void;
  /** daily:chainPlan */
  dailyChainPlan(ids?: any): Promise<any>;
  /** daily:chainStart */
  dailyChainStart(ids?: any): Promise<any>;
  /** daily:chainStop */
  dailyChainStop(): Promise<any>;
  /** daily:chainStatus */
  dailyChainStatus(): Promise<any>;
  /** 事件 daily:chain；回傳取消訂閱的函式 */
  onDailyChain(cb: (payload: any) => void): () => void;
  /** daily:chainConfig */
  dailyChainConfig(): Promise<any>;
  /** 事件 chain:error；回傳取消訂閱的函式 */
  onDailyChainError(cb: (payload: any) => void): () => void;
  /** notices:take */
  noticesTake(): Promise<any>;
  /** od:zhtwInstall */
  odZhtwInstall(): Promise<any>;
  /** od:zhtwRemove */
  odZhtwRemove(): Promise<any>;
  /** od:tasks */
  odTasks(idx?: any): Promise<any>;
  /** od:setTasks */
  odSetTasks(idx?: any, list?: any): Promise<any>;
  /** od:appConfig */
  odAppConfig(idx?: any, appId?: any): Promise<any>;
  /** od:setAppConfig */
  odSetAppConfig(idx?: any, appId?: any, patch?: any): Promise<any>;
  /** od:settings */
  odSettings(idx?: any, appId?: any): Promise<any>;
  /** od:setSettings */
  odSetSettings(idx?: any, appId?: any, patch?: any): Promise<any>;
  /** od:downloadInstaller */
  odDownloadInstaller(): Promise<any>;
  /** od:openGui */
  odOpenGui(): Promise<any>;
  /** od:openConfigDir */
  odOpenConfigDir(): Promise<any>;
  /** 事件 od:progress；回傳取消訂閱的函式 */
  onOdProgress(cb: (payload: any) => void): () => void;
  /** 事件 od:started；回傳取消訂閱的函式 */
  onOdStarted(cb: (payload: any) => void): () => void;
  /** 事件 od:stage；回傳取消訂閱的函式 */
  onOdStage(cb: (payload: any) => void): () => void;
  /** 事件 od:error；回傳取消訂閱的函式 */
  onOdError(cb: (payload: any) => void): () => void;
  /** 事件 od:gamePathFilled；回傳取消訂閱的函式 */
  onOdGamePathFilled(cb: (payload: any) => void): () => void;
  /** me:status */
  meStatus(): Promise<any>;
  /** me:run */
  meRun(): Promise<any>;
  /** me:rerun */
  meRerun(): Promise<any>;
  /** me:importBlueprints */
  meImportBlueprints(text?: any): Promise<any>;
  /** me:importState */
  meImportState(): Promise<any>;
  /** me:rewardLast */
  meRewardLast(): Promise<any>;
  /** essence:get */
  essenceGet(): Promise<any>;
  /** me:essence */
  meEssence(): Promise<any>;
  /** me:undoEssence */
  meUndoEssence(ids?: any): Promise<any>;
  /** me:changeEssence */
  meChangeEssence(change?: any): Promise<any>;
  /** me:essencePlaces */
  meEssencePlaces(ids?: any): Promise<any>;
  /** me:essenceEnabled */
  meEssenceEnabled(on?: any): Promise<any>;
  /** me:essencePrioritize */
  meEssencePrioritize(): Promise<any>;
  /** me:openTool */
  meOpenTool(): Promise<any>;
  /** me:failShot */
  meFailShot(from?: any, at?: any): Promise<any>;
  /** me:openConfigDir */
  meOpenConfigDir(): Promise<any>;
  /** me:tasks */
  meTasks(instanceId?: any): Promise<any>;
  /** me:running */
  meRunning(): Promise<any>;
  /** me:setZhtw */
  meSetZhtw(on?: any): Promise<any>;
  /** me:setBypassModCheck */
  meSetBypassModCheck(on?: any): Promise<any>;
  /** me:setTasks */
  meSetTasks(instanceId?: any, list?: any): Promise<any>;
  /** me:setOption */
  meSetOption(instanceId?: any, taskId?: any, key?: any, value?: any): Promise<any>;
  /** me:addTask */
  meAddTask(instanceId?: any, name?: any): Promise<any>;
  /** me:removeTask */
  meRemoveTask(instanceId?: any, taskId?: any): Promise<any>;
  /** me:downloadPackage */
  meDownloadPackage(): Promise<any>;
  /** 事件 me:progress；回傳取消訂閱的函式 */
  onMeProgress(cb: (payload: any) => void): () => void;
  /** 事件 me:started；回傳取消訂閱的函式 */
  onMeStarted(cb: (payload: any) => void): () => void;
  /** 事件 me:stage；回傳取消訂閱的函式 */
  onMeStage(cb: (payload: any) => void): () => void;
  /** 事件 me:error；回傳取消訂閱的函式 */
  onMeError(cb: (payload: any) => void): () => void;
  /** 事件 me:import；回傳取消訂閱的函式 */
  onMeImport(cb: (payload: any) => void): () => void;
  /** m7a:status */
  m7aStatus(): Promise<any>;
  /** m7a:run */
  m7aRun(): Promise<any>;
  /** m7a:openLauncher */
  m7aOpenLauncher(): Promise<any>;
  /** m7a:openConfigDir */
  m7aOpenConfigDir(): Promise<any>;
  /** m7a:openLogs */
  m7aOpenLogs(): Promise<any>;
  /** m7a:tasks */
  m7aTasks(): Promise<any>;
  /** m7a:running */
  m7aRunning(): Promise<any>;
  /** m7a:setSettings */
  m7aSetSettings(patch?: any): Promise<any>;
  /** m7a:downloadPackage */
  m7aDownloadPackage(): Promise<any>;
  /** 事件 m7a:progress；回傳取消訂閱的函式 */
  onM7aProgress(cb: (payload: any) => void): () => void;
  /** 事件 m7a:started；回傳取消訂閱的函式 */
  onM7aStarted(cb: (payload: any) => void): () => void;
  /** 事件 m7a:stage；回傳取消訂閱的函式 */
  onM7aStage(cb: (payload: any) => void): () => void;
  /** 事件 m7a:error；回傳取消訂閱的函式 */
  onM7aError(cb: (payload: any) => void): () => void;
  /** 事件 daily:waiting；回傳取消訂閱的函式 */
  onDailyWaiting(cb: (payload: any) => void): () => void;
  /** 事件 daily:resume；回傳取消訂閱的函式 */
  onDailyResume(cb: (payload: any) => void): () => void;
  /** elev:status */
  elevStatus(): Promise<any>;
  /** elev:setup */
  elevSetup(): Promise<any>;
  /** elev:remove */
  elevRemove(): Promise<any>;
  /** eff:installFramework */
  effInstallFramework(): Promise<any>;
  /** 事件 eff:progress；回傳取消訂閱的函式 */
  onEffProgress(cb: (payload: any) => void): () => void;
  /** overlay:openMain */
  overlayOpenMain(): Promise<any>;
  /** 事件 overlay:show；回傳取消訂閱的函式 */
  onOverlayShow(cb: (payload: any) => void): () => void;
  /** showcase:query */
  showcaseQuery(gameId?: any, uid?: any): Promise<any>;
  /** showcase:saved */
  showcaseSaved(gameId?: any, uid?: any): Promise<any>;
  /** showcase:recent */
  showcaseRecent(gameId?: any): Promise<any>;
  /** showcase:keep */
  showcaseKeep(gameId?: any, uid?: any, on?: any): Promise<any>;
  /** showcase:forget */
  showcaseForget(gameId?: any, uid?: any): Promise<any>;
  /** charart:set */
  charArtSet(gameId?: any, c?: any, dataUrl?: any): Promise<any>;
  /** charart:clear */
  charArtClear(gameId?: any, c?: any): Promise<any>;
  /** mods:setEnabled */
  setEnabled(gameId?: any, modPath?: any, enabled?: any): Promise<any>;
  /** mods:trash */
  trashMod(gameId?: any, modPath?: any): Promise<any>;
  /** shell:open */
  openPath(gameId?: any, p?: any): Promise<any>;
  /** shell:openExternal */
  openExternal(url?: any): Promise<any>;
  /** chars:sync */
  syncCharacters(gameId?: any): Promise<any>;
  /** chars:createCategory */
  createCategory(gameId?: any, charId?: any): Promise<any>;
  /** chars:fillCovers */
  fillCovers(gameId?: any): Promise<any>;
  /** chars:setMapping */
  setMapping(gameId?: any, folderName?: any, charId?: any): Promise<any>;
  /** mods:moveToCategory */
  moveToCategory(gameId?: any, modPath?: any, target?: any): Promise<any>;
  /** 事件 chars:progress；回傳取消訂閱的函式 */
  onCharProgress(cb: (payload: any) => void): () => void;
  /** mods:setEnabledMany */
  setEnabledMany(gameId?: any, paths?: any, enabled?: any, opts?: any): Promise<any>;
  /** tags:update */
  updateTags(gameId?: any, paths?: any, patch?: any): Promise<any>;
  /** mods:options */
  modOptions(gameId?: any, modPath?: any): Promise<any>;
  /** mods:setOption */
  setModOption(gameId?: any, modPath?: any, file?: any, name?: any, value?: any): Promise<any>;
  /** mods:resetOptions */
  resetModOptions(gameId?: any, modPath?: any): Promise<any>;
  /** mods:health */
  modHealth(gameId?: any): Promise<any>;
  /** 事件 mods:healthProgress；回傳取消訂閱的函式 */
  onModHealthProgress(cb: (payload: any) => void): () => void;
  /** mods:undoPeek */
  undoPeek(gameId?: any): Promise<any>;
  /** mods:undo */
  undoMod(gameId?: any): Promise<any>;
  /** mods:moveMany */
  moveMany(gameId?: any, paths?: any, target?: any, opts?: any): Promise<any>;
  /** mods:trashMany */
  trashMany(gameId?: any, paths?: any): Promise<any>;
  /** mods:conflicts */
  modConflicts(gameId?: any, afterScan?: any): Promise<any>;
  /** mods:rename */
  renameMod(gameId?: any, modPath?: any, name?: any): Promise<any>;
  /** mods:model */
  modModel(gameId?: any, modPath?: any, picked?: any, fill?: any): Promise<any>;
  /** mods:originals */
  modOriginals(gameId?: any, modPath?: any): Promise<any>;
  /** mods:originalsGet */
  modOriginalsGet(gameId?: any, modPath?: any): Promise<any>;
  /** mods:modelImage */
  modImage(gameId?: any, modPath?: any, id?: any): Promise<any>;
  /** mods:hasModel */
  modHasModel(gameId?: any, modPath?: any): Promise<any>;
  /** mods:setPreview */
  setModPreview(gameId?: any, modPath?: any, src?: any): Promise<any>;
  /** updates:get */
  updatesGet(gameId?: any, afterScan?: any): Promise<any>;
  /** updates:check */
  updatesCheck(gameId?: any): Promise<any>;
  /** updates:skip */
  updatesSkip(gameId?: any, modPath?: any, on?: any): Promise<any>;
  /** updates:start */
  updatesStart(gameId?: any, modPath?: any, fileId?: any): Promise<any>;
  /** shaderfix:apply */
  shaderFixApply(gameId?: any, modPath?: any): Promise<any>;
  /** shaderfix:leftover */
  shaderFixLeftover(gameId?: any, known?: any): Promise<any>;
  /** shaderfix:remove */
  shaderFixRemove(gameId?: any, names?: any): Promise<any>;
  /** 事件 updates:progress；回傳取消訂閱的函式 */
  onUpdatesProgress(cb: (payload: any) => void): () => void;
  /** storage:usage */
  storageUsage(): Promise<any>;
  /** storage:clearCache */
  storageClearCache(): Promise<any>;
  /** storage:clearDataCache */
  storageClearDataCache(): Promise<any>;
  /** storage:clearTemp */
  storageClearTemp(): Promise<any>;
  /** storage:openDir */
  storageOpenDir(): Promise<any>;
  /** backups:list */
  backupsList(): Promise<any>;
  /** backups:remove */
  backupsRemove(ids?: any): Promise<any>;
  /** backups:prune */
  backupsPrune(keep?: any): Promise<any>;
  /** backups:previous */
  backupsPrevious(gameId?: any, modPath?: any): Promise<any>;
  /** backups:restore */
  backupsRestore(id?: any): Promise<any>;
  /** backups:open */
  backupsOpen(id?: any): Promise<any>;
  /** overview:get */
  overviewGet(): Promise<any>;
  /** gacha:overview */
  gachaOverview(): Promise<any>;
  /** mods:random */
  randomOutfit(gameId?: any, opts?: any): Promise<any>;
  /** archive:candidates */
  archiveCandidates(gameId?: any, days?: any): Promise<any>;
  /** archive:list */
  archiveList(gameId?: any): Promise<any>;
  /** archive:archive */
  archiveMods(gameId?: any, paths?: any): Promise<any>;
  /** archive:restore */
  archiveRestore(gameId?: any, id?: any): Promise<any>;
  /** archive:remove */
  archiveRemove(id?: any): Promise<any>;
  /** onboard:detect */
  xxmiDetect(): Promise<any>;
  /** onboard:inspect */
  xxmiInspect(dir?: any): Promise<any>;
  /** game:running */
  gameRunning(gameId?: any): Promise<any>;
  /** shots:list */
  listScreenshots(gameId?: any): Promise<any>;
  setZoom(f?: any): any;
  /** prelaunch:check */
  prelaunchCheck(gameId?: any): Promise<any>;
  /** xxmi:launch */
  xxmiLaunch(gameId?: any, opts?: any): Promise<any>;
  /** xxmi:available */
  xxmiAvailable(): Promise<any>;
  /** presets:list */
  presetList(gameId?: any): Promise<any>;
  /** presets:create */
  presetCreate(gameId?: any, name?: any): Promise<any>;
  /** presets:update */
  presetUpdate(gameId?: any, id?: any, patch?: any): Promise<any>;
  /** presets:remove */
  presetRemove(gameId?: any, id?: any): Promise<any>;
  /** presets:preview */
  presetPreview(gameId?: any, id?: any): Promise<any>;
  /** presets:apply */
  presetApply(gameId?: any, id?: any): Promise<any>;
  /** codex:get */
  codexGet(gameId?: any, force?: any): Promise<any>;
  /** codex:detail */
  codexDetail(gameId?: any, kind?: any, id?: any): Promise<any>;
  /** planner:entities */
  plannerEntities(gameId?: any): Promise<any>;
  /** planner:model */
  plannerModel(gameId?: any, kind?: any, id?: any): Promise<any>;
  /** planner:default */
  plannerDefault(gameId?: any, kind?: any, id?: any): Promise<any>;
  /** planner:get */
  plannerGet(gameId?: any): Promise<any>;
  /** planner:save */
  plannerSave(gameId?: any, plan?: any): Promise<any>;
  /** planner:calc */
  plannerCalc(gameId?: any, plan?: any): Promise<any>;
  /** planner:refresh */
  plannerRefresh(gameId?: any): Promise<any>;
  /** planner:hoyoSync */
  plannerHoyoSync(gameId?: any, plan?: any): Promise<any>;
  /** 事件 planner:progress；回傳取消訂閱的函式 */
  onPlannerProgress(cb: (payload: any) => void): () => void;
  /** farm:preview */
  farmPreview(gameId?: any, payload?: any): Promise<any>;
  /** farm:apply */
  farmApply(gameId?: any, payload?: any): Promise<any>;
  /** farm:undo */
  farmUndo(gameId?: any): Promise<any>;
  /** gacha:supported */
  gachaSupported(): Promise<any>;
  /** gacha:accounts */
  gachaAccounts(gameId?: any): Promise<any>;
  /** gacha:get */
  gachaGet(gameId?: any, accountId?: any): Promise<any>;
  /** gacha:update */
  gachaUpdate(gameId?: any, opts?: any): Promise<any>;
  /** gacha:export */
  gachaExport(gameId?: any, accountId?: any, format?: any): Promise<any>;
  /** gacha:import */
  gachaImport(gameId?: any, accountId?: any): Promise<any>;
  /** gacha:official */
  gachaOfficial(gameId?: any): Promise<any>;
  /** gacha:lcxOpen */
  gachaLcxOpen(): Promise<any>;
  /** gacha:lcxRead */
  gachaLcxRead(accountId?: any): Promise<any>;
  /** gacha:lcxClose */
  gachaLcxClose(): Promise<any>;
  /** 事件 gacha:progress；回傳取消訂閱的函式 */
  onGachaProgress(cb: (payload: any) => void): () => void;
  /** 事件 gacha:refreshed；回傳取消訂閱的函式 */
  onGachaRefreshed(cb: (payload: any) => void): () => void;
  /** hoyo:notes */
  hoyoNotes(): Promise<any>;
  /** hoyo:signStatus */
  hoyoSignStatus(): Promise<any>;
  /** hoyo:sign */
  hoyoSign(gameId?: any): Promise<any>;
  /** hoyo:openSignPage */
  hoyoOpenSignPage(gameId?: any): Promise<any>;
  /** hoyo:roles */
  hoyoRoles(gameId?: any): Promise<any>;
  /** hoyo:codesUsed */
  hoyoCodesUsed(gameId?: any, uid?: any): Promise<any>;
  /** hoyo:codesFetch */
  hoyoCodesFetch(gameId?: any, force?: any): Promise<any>;
  /** hoyo:redeem */
  hoyoRedeem(gameId?: any, uid?: any, text?: any): Promise<any>;
  /** hoyo:autoRedeem */
  hoyoAutoRedeem(gameId?: any): Promise<any>;
  /** 事件 hoyo:signed；回傳取消訂閱的函式 */
  onHoyoSigned(cb: (payload: any) => void): () => void;
  /** 事件 hoyo:redeemProgress；回傳取消訂閱的函式 */
  onHoyoRedeemProgress(cb: (payload: any) => void): () => void;
  /** 事件 hoyo:autoRedeemed；回傳取消訂閱的函式 */
  onHoyoAutoRedeemed(cb: (payload: any) => void): () => void;
  /** records:get */
  recordsGet(gameId?: any): Promise<any>;
  /** records:history */
  recordsHistory(gameId?: any, uid?: any): Promise<any>;
  /** records:renderBanner */
  recordsRenderBanner(gameId?: any, ids?: any, opts?: any): Promise<any>;
  /** records:saveBanner */
  recordsSaveBanner(): Promise<any>;
  /** records:copyBanner */
  recordsCopyBanner(): Promise<any>;
  /** records:releaseBanner */
  recordsReleaseBanner(): Promise<any>;
  /** records:refresh */
  recordsRefresh(gameId?: any, opts?: any): Promise<any>;
  /** 事件 records:progress；回傳取消訂閱的函式 */
  onRecordsProgress(cb: (payload: any) => void): () => void;
  /** gacha:loginStatus */
  gachaLoginStatus(gameId?: any): Promise<any>;
  /** gacha:visual */
  gachaVisual(gameId?: any, accountId?: any): Promise<any>;
  /** gacha:grid */
  gachaGrid(gameId?: any, accountId?: any, opts?: any): Promise<any>;
  /** gacha:login */
  gachaLogin(gameId?: any, provider?: any): Promise<any>;
  /** gacha:logout */
  gachaLogout(gameId?: any, provider?: any): Promise<any>;
  /** online:list */
  onlineList(gameId?: any, source?: any, opts?: any): Promise<any>;
  /** online:downloadOrigin */
  onlineDownloadOrigin(gameId?: any, origin?: any): Promise<any>;
  /** presets:export */
  presetExport(gameId?: any, id?: any): Promise<any>;
  /** presets:importPick */
  presetImportPick(gameId?: any): Promise<any>;
  /** presets:importCreate */
  presetImportCreate(gameId?: any, name?: any): Promise<any>;
  /** favs:keys */
  favKeys(gameId?: any): Promise<any>;
  /** favs:toggleMod */
  favToggleMod(gameId?: any, item?: any): Promise<any>;
  /** favs:undo */
  favUndo(kind?: any, key?: any): Promise<any>;
  /** favs:toggleAuthor */
  favToggleAuthor(author?: any): Promise<any>;
  /** favs:mods */
  favMods(gameId?: any, cachedOnly?: any): Promise<any>;
  /** favs:feed */
  favFeed(gameId?: any): Promise<any>;
  /** favs:markSeen */
  favMarkSeen(gameId?: any, kind?: any): Promise<any>;
  /** online:details */
  onlineDetails(gameId?: any, source?: any, modId?: any): Promise<any>;
  /** online:author */
  authorPage(gameId?: any, authorId?: any, page?: any): Promise<any>;
  /** translate:status */
  translateStatus(): Promise<any>;
  /** translate:install */
  translateInstall(lang?: any): Promise<any>;
  /** translate:cancel */
  translateCancel(lang?: any): Promise<any>;
  /** translate:remove */
  translateRemove(lang?: any): Promise<any>;
  /** translate:names */
  translateNames(gameId?: any, list?: any): Promise<any>;
  /** translate:page */
  translatePage(texts?: any, hint?: any): Promise<any>;
  /** 事件 translate:status；回傳取消訂閱的函式 */
  onTranslateStatus(cb: (payload: any) => void): () => void;
  /** online:translate */
  onlineTranslate(gameId?: any, texts?: any, opts?: any): Promise<any>;
  /** link:lookup */
  linkLookup(gameId?: any, url?: any): Promise<any>;
  /** link:set */
  linkSet(gameId?: any, modPath?: any, opts?: any): Promise<any>;
  /** link:remove */
  linkRemove(gameId?: any, modPath?: any): Promise<any>;
  /** jobs:replaceChoices */
  replaceChoices(id?: any): Promise<any>;
  /** online:download */
  onlineDownload(gameId?: any, source?: any, modId?: any, fileId?: any): Promise<any>;
  /** local:pick */
  pickArchives(gameId?: any): Promise<any>;
  /** local:fromPaths */
  installFromPaths(gameId?: any, paths?: any): Promise<any>;
  pathForFile(file?: any): any;
  /** jobs:list */
  listJobs(): Promise<any>;
  /** jobs:install */
  installJob(id?: any, opts?: any): Promise<any>;
  /** jobs:cancel */
  cancelJob(id?: any): Promise<any>;
  /** jobs:pause */
  pauseJob(id?: any): Promise<any>;
  /** jobs:resume */
  resumeJob(id?: any): Promise<any>;
  /** jobs:retry */
  retryJob(id?: any): Promise<any>;
  /** jobs:trashLocal */
  trashLocalJob(id?: any): Promise<any>;
  /** jobs:unpack */
  unpackJob(id?: any, opts?: any): Promise<any>;
  /** 事件 jobs:update；回傳取消訂閱的函式 */
  onJobUpdate(cb: (payload: any) => void): () => void;
  /** 事件 jobs:removed；回傳取消訂閱的函式 */
  onJobRemoved(cb: (payload: any) => void): () => void;
  /** 事件 jobs:focus；回傳取消訂閱的函式 */
  onJobFocus(cb: (payload: any) => void): () => void;
  /** nexus:status */
  nexusStatus(): Promise<any>;
  /** nexus:setKey */
  nexusSetKey(key?: any): Promise<any>;
  /** nexus:clearKey */
  nexusClearKey(): Promise<any>;
  /** nxm:register */
  nxmRegister(): Promise<any>;
  /** nxm:unregister */
  nxmUnregister(): Promise<any>;
  /** blueprint:get */
  blueprintGet(force?: any): Promise<any>;
  /** bpconv:status */
  bpConvStatus(): Promise<any>;
  /** bpconv:recent */
  bpConvRecent(): Promise<any>;
  /** bpconv:history */
  bpConvHistory(): Promise<any>;
  /** bpconv:submit */
  bpConvSubmit(req?: any): Promise<any>;
  /** bpconv:job */
  bpConvJob(id?: any): Promise<any>;
  /** bpconv:jobPreview */
  bpConvJobPreview(id?: any): Promise<any>;
  /** bpconv:startPreview */
  bpConvStartPreview(req?: any): Promise<any>;
  /** bpconv:preview */
  bpConvPreview(id?: any): Promise<any>;
  /** bpconv:forget */
  bpConvForget(id?: any): Promise<any>;
  /** update:state */
  updateState(): Promise<any>;
  /** update:check */
  updateCheck(): Promise<any>;
  /** update:checkIfStale */
  updateCheckIfStale(): Promise<any>;
  /** update:download */
  updateDownload(): Promise<any>;
  /** update:install */
  updateInstall(): Promise<any>;
  /** update:openReleases */
  updateOpenReleases(): Promise<any>;
  /** 事件 update:status；回傳取消訂閱的函式 */
  onUpdateStatus(cb: (payload: any) => void): () => void;
}

interface Window {
  modhub: ModhubApi;
}
