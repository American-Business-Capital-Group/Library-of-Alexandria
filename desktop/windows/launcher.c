// Open one fixed HTTPS site in Microsoft Edge's standalone app window.
#define WIN32_LEAN_AND_MEAN
#define UNICODE
#define _UNICODE

#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <strsafe.h>

#define LIBRARY_URL L"https://libraryofalexandria.si/library"
static const wchar_t TITLE[] = L"The Library of Alexandria";

static BOOL start_edge(int folder_id) {
    wchar_t exe[MAX_PATH];
    if (SHGetFolderPathW(NULL, folder_id, NULL, SHGFP_TYPE_CURRENT, exe) != S_OK)
        return FALSE;
    if (FAILED(StringCchCatW(exe, ARRAYSIZE(exe), L"\\Microsoft\\Edge\\Application\\msedge.exe")))
        return FALSE;
    const DWORD attributes = GetFileAttributesW(exe);
    if (attributes == INVALID_FILE_ATTRIBUTES || (attributes & FILE_ATTRIBUTE_DIRECTORY))
        return FALSE;
    // A fully qualified path avoids searching the working directory or PATH.
    HINSTANCE result = ShellExecuteW(NULL, L"open", exe, L"--app=" LIBRARY_URL,
                                    NULL, SW_SHOWNORMAL);
    return (INT_PTR)result > 32;
}

int WINAPI WinMain(HINSTANCE instance, HINSTANCE previous, LPSTR args, int show) {
    (void)instance;
    (void)previous;
    (void)args;
    (void)show;
    HRESULT com = CoInitializeEx(NULL, COINIT_APARTMENTTHREADED);
    BOOL opened = start_edge(CSIDL_PROGRAM_FILESX86) ||
                  start_edge(CSIDL_PROGRAM_FILES) ||
                  start_edge(CSIDL_LOCAL_APPDATA);
    if (!opened && MessageBoxW(NULL,
        L"Microsoft Edge could not open the Library in an app window.\n\n"
        L"Open " LIBRARY_URL L" in your default browser instead?",
        TITLE, MB_ICONQUESTION | MB_YESNO | MB_DEFBUTTON1) == IDYES) {
        opened = (INT_PTR)ShellExecuteW(NULL, L"open", LIBRARY_URL,
                                       NULL, NULL, SW_SHOWNORMAL) > 32;
        if (!opened)
            MessageBoxW(NULL, L"Open " LIBRARY_URL L" in a browser to sign in.",
                        TITLE, MB_ICONINFORMATION | MB_OK);
    }
    if (SUCCEEDED(com)) CoUninitialize();
    return opened ? 0 : 1;
}
