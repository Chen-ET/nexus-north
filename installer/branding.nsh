; Branded pages built on the open-source NSIS Modern UI 2.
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
