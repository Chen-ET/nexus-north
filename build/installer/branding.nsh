; Branded pages built on the open-source NSIS Modern UI 2.
; Avoid electron-builder's directory-prefix process detection: an installer or
; elevation helper inside INSTDIR is not a running Nexus North client.
!macro customCheckAppRunning
  InitPluginsDir
  File /oname=$PLUGINSDIR\nexus-close-running-app.ps1 "${PROJECT_DIR}\build\installer\close-running-app.ps1"
  File /oname=$PLUGINSDIR\process-policy.ps1 "${PROJECT_DIR}\build\installer\process-policy.ps1"
  nexusCheckAgain:
    nsExec::ExecToStack '"$PowerShellPath" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\nexus-close-running-app.ps1" -InstallDirectory "$INSTDIR" -ExecutableName "${APP_EXECUTABLE_FILENAME}" -CheckOnly'
    Pop $R0
    Pop $R2
    StrCmp $R0 "0" nexusNotRunning
    StrCmp $R0 "1" nexusClientRunning nexusCannotClose
  nexusClientRunning:
    ${IfNot} ${isUpdated}
      MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "请先保存工作。安装需要关闭正在运行的 ${PRODUCT_NAME}，是否继续？" /SD IDCANCEL IDOK nexusCloseClient
      Quit
    ${EndIf}
  nexusCloseClient:
    nsExec::ExecToStack '"$PowerShellPath" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\nexus-close-running-app.ps1" -InstallDirectory "$INSTDIR" -ExecutableName "${APP_EXECUTABLE_FILENAME}"'
    Pop $R0
    Pop $R2
    StrCmp $R0 "0" nexusNotRunning
  nexusCannotClose:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "无法确认 ${PRODUCT_NAME} 客户端已退出。请关闭实际客户端；若客户端以管理员身份运行，请用相同权限重新运行安装器。" /SD IDCANCEL IDRETRY nexusCheckAgain
    Quit
  nexusNotRunning:
!macroend
SetFont "Microsoft YaHei UI" 9
!define MUI_BGCOLOR "FFFFFF"
!define MUI_TEXTCOLOR "192D4C"
!define MUI_FINISHPAGE_TITLE "${PRODUCT_NAME} 已准备就绪"
!define MUI_FINISHPAGE_TEXT "安装已完成。您可以从桌面或开始菜单打开 ${PRODUCT_NAME}。$\r$\n$\r$\n连接工作空间，继续今天的工作。"
!define MUI_FINISHPAGE_RUN_TEXT "立即打开 ${PRODUCT_NAME}"
!macro customWelcomePage
  !insertmacro skipPageIfUpdated
  !define MUI_WELCOMEPAGE_TITLE "欢迎使用 ${PRODUCT_NAME}"
  !define MUI_WELCOMEPAGE_TEXT "您的独立桌面工作空间。$\r$\n$\r$\n接下来可选择安装位置，安装完成后即可打开工作台。$\r$\n$\r$\n使用工作台需要网络连接。"
  !insertmacro MUI_PAGE_WELCOME
!macroend

