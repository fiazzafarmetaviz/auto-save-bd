const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

let settingsPanel = undefined;
let fileWatcher = undefined;
let contextGlobal = undefined;
let fileStatusMap = new Map(); // Track file sync status: 'synced', 'changed', 'error', 'pending'
let lastSaveTimeMap = new Map(); // Track last save time for each file to prevent frequent updates

function activate(context) {
    contextGlobal = context;

    // Register command to open settings
    let openSettingsCommand = vscode.commands.registerCommand('autoSaveBd.openSettings', () => {
        createSettingsPanel(context);
    });

    context.subscriptions.push(openSettingsCommand);

    // Setup file watcher
    setupFileWatcher(context);
    
    // Setup daily log clearing
    setupDailyLogClearing();
    
    // Register file decoration provider for status indicators
    const fileDecorationProvider = new FileDecorationProvider();
    context.subscriptions.push(
        vscode.window.registerFileDecorationProvider(fileDecorationProvider)
    );
}

function createSettingsPanel(context) {
    const columnToShowIn = vscode.window.activeTextEditor
        ? vscode.ViewColumn.Beside
        : vscode.ViewColumn.One;

    if (settingsPanel) {
        settingsPanel.reveal(columnToShowIn);
        return;
    }

    // Create and show panel
    settingsPanel = vscode.window.createWebviewPanel(
        'autoSaveBdSettings',
        'Brilliant Directories Widgets Sync',
        columnToShowIn,
        {
            enableScripts: true,
            retainContextWhenHidden: true
        }
    );

    // Set the webview's initial html content
    settingsPanel.webview.html = getWebviewContent(settingsPanel.webview, context);

    // Handle messages from the webview
    settingsPanel.webview.onDidReceiveMessage(
        message => {
            switch (message.command) {
                case 'load':
                    loadFolders(settingsPanel.webview);
                    return;
                case 'addFolder':
                    showAddFolderForm();
                    return;
                case 'saveFolder':
                    saveFolderSettingsFromForm(message.folderPath, message.apiKey, message.domain, message.enabled);
                    return;
                case 'editFolder':
                    showEditFolderForm(message.folderPath);
                    return;
                case 'updateFolder':
                    updateFolderSettings(message.folderPath, message.apiKey, message.domain, message.enabled);
                    return;
                case 'removeFolder':
                    removeFolder(message.folderPath);
                    return;
                case 'loadFolders':
                    loadFolders(settingsPanel.webview);
                    return;
                case 'toggleFolder':
                    toggleFolder(message.folderPath, message.enabled);
                    return;
                case 'toggleGlobal':
                    toggleGlobal(message.enabled);
                    return;
                case 'viewLogs':
                    viewLogs(message.folderPath);
                    return;
                case 'clearAllData':
                    clearAllSettings();
                    return;
                case 'loadAllWidgets':
                    loadAllWidgets(message.folderPath);
                    return;
            }
        },
        null,
        context.subscriptions
    );

    // Clean up when panel is closed
    settingsPanel.onDidDispose(
        () => {
            settingsPanel = undefined;
        },
        null,
        context.subscriptions
    );

    // Load settings when panel is ready
    settingsPanel.webview.onDidReceiveMessage(
        message => {
            if (message.command === 'ready') {
                loadFolders(settingsPanel.webview);
            }
        },
        null,
        context.subscriptions
    );
}

// Show add folder form
async function showAddFolderForm() {
    const folderUri = await vscode.window.showOpenDialog({
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: false,
        openLabel: 'Select Folder'
    });

    if (!folderUri || folderUri.length === 0) {
        return;
    }

    const folderPath = folderUri[0].fsPath;

    // Check if folder already exists
    const folderSettings = getFolderSettings();
    if (folderSettings[folderPath]) {
        if (settingsPanel) {
            settingsPanel.webview.postMessage({
                command: 'showError',
                message: 'This folder already has settings configured'
            });
            // Refresh folder list to show existing folders
            loadFolders(settingsPanel.webview);
        }
        return;
    }

    // Send folder path to webview to show form
    if (settingsPanel) {
        settingsPanel.webview.postMessage({
            command: 'showAddFolderForm',
            folderPath: folderPath,
            folderName: path.basename(folderPath)
        });
    }
}

// Save folder settings from form
function saveFolderSettingsFromForm(folderPath, apiKey, domain, enabled) {
    if (!apiKey || !domain) {
        if (settingsPanel) {
            settingsPanel.webview.postMessage({
                command: 'showError',
                message: 'Please enter both API Key and Domain'
            });
        }
        return;
    }

    const folderSettings = getFolderSettings();
    folderSettings[folderPath] = {
        apiKey: apiKey,
        domain: domain,
        enabled: enabled !== false
    };
    saveFolderSettings(folderSettings);

    if (settingsPanel) {
        settingsPanel.webview.postMessage({
            command: 'showSuccess',
            message: `Settings saved for folder: ${path.basename(folderPath)}`
        });
        loadFolders(settingsPanel.webview);
    }
}

// Show edit folder form
function showEditFolderForm(folderPath) {
    const folderSettings = getFolderSettings();
    const settings = folderSettings[folderPath];
    
    if (!settings) {
        return;
    }

    if (settingsPanel) {
        settingsPanel.webview.postMessage({
            command: 'showEditFolderForm',
            folderPath: folderPath,
            folderName: path.basename(folderPath),
            apiKey: settings.apiKey || '',
            domain: settings.domain || '',
            enabled: settings.enabled !== false
        });
    }
}

// Update folder settings
function updateFolderSettings(folderPath, apiKey, domain, enabled) {
    if (!apiKey || !domain) {
        if (settingsPanel) {
            settingsPanel.webview.postMessage({
                command: 'showError',
                message: 'Please enter both API Key and Domain'
            });
        }
        return;
    }

    const folderSettings = getFolderSettings();
    if (folderSettings[folderPath]) {
        folderSettings[folderPath] = {
            apiKey: apiKey,
            domain: domain,
            enabled: enabled !== false
        };
        saveFolderSettings(folderSettings);

        if (settingsPanel) {
            settingsPanel.webview.postMessage({
                command: 'showSuccess',
                message: `Settings updated for folder: ${path.basename(folderPath)}`
            });
            loadFolders(settingsPanel.webview);
        }
    }
}

// Remove folder settings
function removeFolder(folderPath) {
    vscode.window.showWarningMessage(
        `Remove settings for folder: ${path.basename(folderPath)}?`,
        { modal: true },
        'Yes',
        'No'
    ).then(selection => {
        if (selection === 'Yes') {
            const folderSettings = getFolderSettings();
            delete folderSettings[folderPath];
            saveFolderSettings(folderSettings);

            vscode.window.showInformationMessage('Folder settings removed successfully!');
            
            if (settingsPanel) {
                loadFolders(settingsPanel.webview);
            }
        }
    });
}

// Get folder settings
function getFolderSettings() {
    if (!contextGlobal) return {};
    return contextGlobal.globalState.get('folderSettings', {});
}

// Save folder settings
function saveFolderSettings(folderSettings) {
    if (!contextGlobal) return;
    contextGlobal.globalState.update('folderSettings', folderSettings);
}

// Get settings for a specific file path
function getSettingsForFile(filePath) {
    const folderSettings = getFolderSettings();
    
    // Normalize file path
    const normalizedFilePath = path.normalize(filePath);
    
    // Find the most specific folder that contains this file
    let bestMatch = null;
    let bestMatchLength = 0;
    
    for (const folderPath in folderSettings) {
        const normalizedFolderPath = path.normalize(folderPath);
        
        // Check if file is within this folder
        if (normalizedFilePath.startsWith(normalizedFolderPath + path.sep) || 
            normalizedFilePath.startsWith(normalizedFolderPath)) {
            // Use the longest matching path (most specific)
            if (normalizedFolderPath.length > bestMatchLength) {
                bestMatch = folderPath;
                bestMatchLength = normalizedFolderPath.length;
            }
        }
    }
    
    if (bestMatch && folderSettings[bestMatch]) {
        return {
            isFolderSpecific: true,
            folderPath: bestMatch,
            ...folderSettings[bestMatch]
        };
    }
    
    return {
        isFolderSpecific: false,
        folderPath: null
    };
}

// Load folders list
function loadFolders(webview) {
    const folderSettings = getFolderSettings();
    const folders = Object.keys(folderSettings).map(folderPath => ({
        path: folderPath,
        name: path.basename(folderPath),
        ...folderSettings[folderPath]
    }));

    const globalEnabled = isExtensionGloballyEnabled();

    webview.postMessage({
        command: 'loadFolders',
        folders: folders,
        globalEnabled: globalEnabled
    });
}

// Toggle folder enabled/disabled
function toggleFolder(folderPath, enabled) {
    const folderSettings = getFolderSettings();
    if (folderSettings[folderPath]) {
        folderSettings[folderPath].enabled = enabled;
        saveFolderSettings(folderSettings);
        
        if (settingsPanel) {
            loadFolders(settingsPanel.webview);
        }
    }
}

// Get global extension enabled state
function isExtensionGloballyEnabled() {
    if (!contextGlobal) return true; // Default to enabled
    return contextGlobal.globalState.get('extensionGloballyEnabled', true);
}

// Set global extension enabled state
function setExtensionGloballyEnabled(enabled) {
    if (!contextGlobal) return;
    contextGlobal.globalState.update('extensionGloballyEnabled', enabled);
}

// Toggle global extension enabled/disabled
function toggleGlobal(enabled) {
    setExtensionGloballyEnabled(enabled);
    
    if (settingsPanel) {
        loadFolders(settingsPanel.webview);
    }
}

// Generate random 5-character code (mix of letters and numbers)
function generateRandomCode() {
    const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let code = '';
    for (let i = 0; i < 5; i++) {
        code += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return code;
}

// Clear all settings and data
function clearAllSettings() {
    const randomCode = generateRandomCode();
    
    vscode.window.showWarningMessage(
        `⚠️ WARNING: This will clear ALL folder settings, API keys, and domains!\n\nTo confirm, please type this code: ${randomCode}`,
        { modal: true }
    ).then(() => {
        // Ask user to type the code
        vscode.window.showInputBox({
            prompt: `Type the confirmation code shown above to clear all settings`,
            placeHolder: `Enter code: ${randomCode}`,
            ignoreFocusOut: true,
            validateInput: (value) => {
                if (!value || value.trim() === '') {
                    return `Please enter the code: ${randomCode}`;
                }
                if (value.trim() !== randomCode) {
                    return `Code does not match. Please type: ${randomCode}`;
                }
                return null;
            }
        }).then(enteredCode => {
            if (enteredCode && enteredCode.trim() === randomCode) {
                // Code matches, clear all settings
                if (contextGlobal) {
                    // Clear folder settings
                    contextGlobal.globalState.update('folderSettings', {});
                    // Clear global enabled state (reset to default)
                    contextGlobal.globalState.update('extensionGloballyEnabled', true);
                    // Clear widget ID mappings
                    contextGlobal.globalState.update('widgetIdMappings', {});
                }
                
                vscode.window.showInformationMessage('All settings cleared successfully!');
                
                if (settingsPanel) {
                    loadFolders(settingsPanel.webview);
                }
            } else {
                vscode.window.showWarningMessage('Confirmation code did not match. Settings were NOT cleared.');
            }
        });
    });
}

function getWebviewContent(webview, context) {
    const fs = require('fs');
    const path = require('path');
    
    // Read CSS and JS files
    const cssPath = path.join(context.extensionPath, 'media', 'main.css');
    const jsPath = path.join(context.extensionPath, 'media', 'main.js');
    
    let cssContent = '';
    let jsContent = '';
    
    try {
        cssContent = fs.readFileSync(cssPath, 'utf8');
    } catch (e) {
        console.error('Error reading CSS:', e);
    }
    
    try {
        jsContent = fs.readFileSync(jsPath, 'utf8');
    } catch (e) {
        console.error('Error reading JS:', e);
    }

    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <style>${cssContent}</style>
    <title>API Settings</title>
</head>
<body>
    <div class="container">
        <h1>Brilliant Directories Widgets Sync</h1>
        
        <div class="folder-section">
            <div class="global-toggle-section">
                <label class="switch">
                    <input type="checkbox" id="globalToggle">
                    <span class="slider"></span>
                </label>
                <span id="globalToggleText">Extension: <span id="globalStatus">Enabled</span></span>
            </div>
            <p>Configure API keys and domains for specific folders. Settings apply to the selected folder and all its subfolders.</p>
            <div style="display: flex; gap: 10px; margin-bottom: 15px;">
                <button id="addFolderBtn" class="btn btn-primary">➕ Add Folder</button>
                <button id="clearAllDataBtn" class="btn btn-danger">🗑️ Clear All Settings</button>
            </div>
            
            <!-- Add Folder Form (hidden by default) -->
            <div id="addFolderForm" class="folder-form" style="display: none;">
                <h3>Add New Folder</h3>
                <div class="form-group">
                    <label>Selected Folder:</label>
                    <input type="text" id="addFolderPath" readonly>
                </div>
                <div class="form-group">
                    <label for="addApiKey">API Key:</label>
                    <input type="password" id="addApiKey" placeholder="Enter API key">
                    <button type="button" class="toggle-password" id="toggleAddApiKey">👁️</button>
                </div>
                <div class="form-group">
                    <label for="addDomain">Domain:</label>
                    <input type="text" id="addDomain" placeholder="Enter domain">
                </div>
                <div class="form-group">
                    <label style="display: flex; align-items: center; gap: 10px;">
                        <span>Enable this folder:</span>
                        <label class="switch switch-small">
                            <input type="checkbox" id="addEnabled" checked>
                            <span class="slider slider-small"></span>
                        </label>
                    </label>
                </div>
                <div class="button-group">
                    <button id="saveFolderBtn" class="btn btn-primary">Save</button>
                    <button id="cancelAddBtn" class="btn btn-secondary">Cancel</button>
                </div>
            </div>

            <!-- Edit Folder Form (hidden by default) -->
            <div id="editFolderForm" class="folder-form" style="display: none;">
                <h3>Edit Folder Settings</h3>
                <div class="form-group">
                    <label>Folder:</label>
                    <input type="text" id="editFolderPath" readonly>
                </div>
                <div class="form-group">
                    <label for="editApiKey">API Key:</label>
                    <input type="password" id="editApiKey" placeholder="Enter API key">
                    <button type="button" class="toggle-password" id="toggleEditApiKey">👁️</button>
                </div>
                <div class="form-group">
                    <label for="editDomain">Domain:</label>
                    <input type="text" id="editDomain" placeholder="Enter domain">
                </div>
                <div class="form-group">
                    <label style="display: flex; align-items: center; gap: 10px;">
                        <span>Enable this folder:</span>
                        <label class="switch switch-small">
                            <input type="checkbox" id="editEnabled">
                            <span class="slider slider-small"></span>
                        </label>
                    </label>
                </div>
                <div class="button-group">
                    <button id="updateFolderBtn" class="btn btn-primary">Update</button>
                    <button id="cancelEditBtn" class="btn btn-secondary">Cancel</button>
                </div>
            </div>

            <!-- Success/Error Messages -->
            <div id="messageBox" style="display: none;"></div>

            <div id="foldersList" class="folders-list"></div>
        </div>
    </div>

    <script>${jsContent}</script>
</body>
</html>`;
}


function setupFileWatcher(context) {
    // Watch for file creation, changes, and deletion in workspace
    if (vscode.workspace.workspaceFolders && vscode.workspace.workspaceFolders.length > 0) {
        const workspaceFolder = vscode.workspace.workspaceFolders[0];
        const pattern = new vscode.RelativePattern(workspaceFolder, '**/*');
        
        fileWatcher = vscode.workspace.createFileSystemWatcher(pattern);
        
        // Handle file creation - create widget
        fileWatcher.onDidCreate(async (uri) => {
            await handleFileCreate(uri);
        });
        
        // Handle file changes - update widget
        fileWatcher.onDidChange(async (uri) => {
            await handleFileChange(uri);
        });
        
        // Handle file rename - update widget name
        fileWatcher.onDidRename(async (e) => {
            await handleFileRename(e.oldUri, e.newUri);
        });
        
        // Handle file open - sync and load widget data
        vscode.workspace.onDidOpenTextDocument(async (document) => {
            if (document.uri.scheme === 'file') {
                await handleFileOpen(document.uri);
            }
        });
        
        // Note: File deletion is disabled - we don't delete widgets when files are deleted
        
        context.subscriptions.push(fileWatcher);
    }
}

// View logs for a folder
function viewLogs(folderPath) {
    const logFile = path.join(folderPath, 'extension-logs.html');
    if (fs.existsSync(logFile)) {
        // Convert Windows path to file:// URL format
        let fileUrl = logFile.replace(/\\/g, '/');
        // Ensure it starts with drive letter format
        if (fileUrl.match(/^[A-Za-z]:/)) {
            fileUrl = fileUrl.replace(/^([A-Za-z]):/, '/$1:');
        }
        // Encode spaces and special characters
        fileUrl = 'file://' + encodeURI(fileUrl).replace(/#/g, '%23');
        
        // Open in default browser using child_process
        const { exec } = require('child_process');
        const command = process.platform === 'win32' 
            ? `start "" "${fileUrl}"`
            : process.platform === 'darwin'
            ? `open "${fileUrl}"`
            : `xdg-open "${fileUrl}"`;
        
        exec(command, (error) => {
            if (error) {
                // Fallback: try opening in VS Code
                const uri = vscode.Uri.file(logFile);
                vscode.commands.executeCommand('vscode.open', uri);
            }
        });
    } else {
        vscode.window.showInformationMessage('No log file found for this folder yet.');
    }
}

// Log API calls and responses to extension-logs.html (in folder root)
function logAPI(filePath, folderRoot, action, endpoint, requestData, response, error) {
    try {
        // Use folder root for log file location
        const logFile = path.join(folderRoot, 'extension-logs.html');
        const timestamp = new Date().toISOString();
        
        // Ensure directory exists
        if (!fs.existsSync(folderRoot)) {
            fs.mkdirSync(folderRoot, { recursive: true });
        }
        
        // Check if file exists
        const fileExists = fs.existsSync(logFile);
        let existingContent = '';
        
        if (fileExists) {
            existingContent = fs.readFileSync(logFile, 'utf8');
            // Remove closing tags to insert new entry
            existingContent = existingContent.replace('</body></html>', '');
        }
        
        // Create HTML log entry
        const logEntry = createHTMLLogEntry(timestamp, action, path.basename(filePath), filePath, endpoint, requestData, response, error);
        
        // If new file, create full HTML structure
        if (!fileExists) {
            const htmlContent = getHTMLTemplate(folderRoot) + logEntry + '</body></html>';
            fs.writeFileSync(logFile, htmlContent, 'utf8');
        } else {
            // Append to existing file
            fs.writeFileSync(logFile, existingContent + logEntry + '</body></html>', 'utf8');
        }
    } catch (e) {
        // Silently fail - don't log errors
    }
}

// Get HTML template with Tailwind
function getHTMLTemplate(folderRoot) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Extension Logs - ${path.basename(folderRoot)}</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <style>
        body { font-family: system-ui, -apple-system, sans-serif;color:white; }
        .log-entry { transition: all 0.3s; }
        .log-entry:hover { transform: translateX(4px); }
        pre { white-space: pre-wrap; word-wrap: break-word; }
    </style>
</head>
<body class="bg-gray-50 dark:bg-gray-900 min-h-screen p-4">
    <div class="max-w-6xl mx-auto">
        <div class="bg-white dark:bg-gray-800 rounded-lg shadow-lg p-6 mb-6">
            <h1 class="text-3xl font-bold text-gray-900 dark:text-white mb-2">Extension Logs</h1>
            <p class="text-gray-600 dark:text-gray-400">Folder: <span class="font-mono text-sm">${folderRoot}</span></p>
            <p class="text-sm text-gray-500 dark:text-gray-500 mt-2">Logs are automatically cleared daily</p>
        </div>
        <div class="space-y-4">
`;
}

// Create HTML log entry
function createHTMLLogEntry(timestamp, action, fileName, fullPath, endpoint, requestData, response, error) {
    const date = new Date(timestamp);
    const formattedDate = date.toLocaleString();
    const isError = !!error;
    const bgColor = isError ? 'bg-red-50 dark:bg-red-900/20' : 'bg-white dark:bg-gray-800';
    const borderColor = isError ? 'border-red-300 dark:border-red-700' : 'border-gray-200 dark:border-gray-700';
    
    let html = `
        <div class="log-entry ${bgColor} border-l-4 ${borderColor} rounded-lg shadow-sm p-4">
            <div class="flex justify-between items-start mb-3">
                <div>
                    <span class="inline-block px-3 py-1 rounded-full text-xs font-semibold ${
                        isError ? 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-200' : 
                        action.includes('ERROR') ? 'bg-yellow-100 text-yellow-800 dark:bg-yellow-900 dark:text-yellow-200' :
                        'bg-blue-100 text-blue-800 dark:bg-blue-900 dark:text-blue-200'
                    }">${action}</span>
                    <span class="ml-3 text-sm text-gray-600 dark:text-gray-400">${formattedDate}</span>
                </div>
            </div>
            <div class="space-y-2 text-sm">
                <div><strong class="text-gray-700 dark:text-gray-300">File:</strong> <span class="font-mono text-gray-900 dark:text-gray-100">${fileName}</span></div>
                <div><strong class="text-gray-700 dark:text-gray-300">Path:</strong> <span class="font-mono text-xs text-gray-600 dark:text-gray-400">${fullPath}</span></div>
                <div><strong class="text-gray-700 dark:text-gray-300">Endpoint:</strong> <span class="font-mono text-gray-900 dark:text-gray-100">${endpoint}</span></div>
`;
    
    if (requestData) {
        html += `
                <div class="mt-3">
                    <strong class="text-gray-700 dark:text-gray-300">Request Data:</strong>
                    <pre class="mt-1 p-3 bg-gray-100 dark:bg-gray-900 rounded text-xs overflow-x-auto">${escapeHtml(JSON.stringify(requestData, null, 2))}</pre>
                </div>
`;
    }
    
    if (error) {
        html += `
                <div class="mt-3">
                    <strong class="text-red-700 dark:text-red-400">Error:</strong>
                    <pre class="mt-1 p-3 bg-red-50 dark:bg-red-900/30 rounded text-xs text-red-800 dark:text-red-200">${escapeHtml(error.message || error)}</pre>
                </div>
`;
    } else if (response) {
        html += `
                <div class="mt-3">
                    <strong class="text-gray-700 dark:text-gray-300">Response:</strong>
                    <pre class="mt-1 p-3 bg-gray-100 dark:bg-gray-900 rounded text-xs overflow-x-auto">${escapeHtml(JSON.stringify(response, null, 2))}</pre>
                </div>
`;
    }
    
    html += `
            </div>
        </div>
`;
    
    return html;
}

// Escape HTML
function escapeHtml(text) {
    const map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };
    return text.replace(/[&<>"']/g, m => map[m]);
}

// Setup daily log clearing
function setupDailyLogClearing() {
    // Check and clear logs daily
    const lastClearDate = contextGlobal?.globalState.get('lastLogClearDate', '');
    const today = new Date().toDateString();
    
    if (lastClearDate !== today) {
        clearAllLogFiles();
        if (contextGlobal) {
            contextGlobal.globalState.update('lastLogClearDate', today);
        }
    }
    
    // Schedule daily check (every 24 hours)
    setInterval(() => {
        const currentDate = new Date().toDateString();
        const storedDate = contextGlobal?.globalState.get('lastLogClearDate', '');
        if (storedDate !== currentDate) {
            clearAllLogFiles();
            if (contextGlobal) {
                contextGlobal.globalState.update('lastLogClearDate', currentDate);
            }
        }
    }, 24 * 60 * 60 * 1000); // 24 hours
}

// Clear all log files in configured folders
function clearAllLogFiles() {
    try {
        const folderSettings = getFolderSettings();
        for (const folderPath in folderSettings) {
            const logFile = path.join(folderPath, 'extension-logs.html');
            if (fs.existsSync(logFile)) {
                try {
                    // Instead of deleting, recreate with empty HTML structure
                    const htmlContent = getHTMLTemplate(folderPath) + '</body></html>';
                    fs.writeFileSync(logFile, htmlContent, 'utf8');
                } catch (e) {
                    // Silently fail
                }
            }
        }
    } catch (e) {
        // Silently fail
    }
}

// Log general activities to extension-logs.html (in folder root)
function logActivity(filePath, folderRoot, message) {
    try {
        // Use folder root for log file location
        const logFile = path.join(folderRoot, 'extension-logs.html');
        const timestamp = new Date().toISOString();
        const date = new Date(timestamp);
        const formattedDate = date.toLocaleString();
        
        // Ensure directory exists
        if (!fs.existsSync(folderRoot)) {
            fs.mkdirSync(folderRoot, { recursive: true });
        }
        
        // Check if file exists and has valid HTML structure
        const fileExists = fs.existsSync(logFile);
        let existingContent = '';
        let needsStructure = false;
        
        if (fileExists) {
            try {
                existingContent = fs.readFileSync(logFile, 'utf8');
                // Check if file has HTML structure
                if (!existingContent.includes('<!DOCTYPE html>') || !existingContent.includes('</body></html>')) {
                    needsStructure = true;
                    existingContent = '';
                } else {
                    // Remove closing tags to insert new entry
                    existingContent = existingContent.replace('</body></html>', '');
                }
            } catch (e) {
                needsStructure = true;
                existingContent = '';
            }
        } else {
            needsStructure = true;
        }
        
        // Create HTML log entry for activity
        const logEntry = `
        <div class="log-entry bg-white dark:bg-gray-800 border-l-4 border-gray-300 dark:border-gray-600 rounded-lg shadow-sm p-4">
            <div class="flex justify-between items-start mb-2">
                <span class="inline-block px-3 py-1 rounded-full text-xs font-semibold bg-gray-100 text-gray-800 dark:bg-gray-700 dark:text-gray-200">ACTIVITY</span>
                <span class="text-sm text-gray-600 dark:text-gray-400">${formattedDate}</span>
            </div>
            <div class="text-sm text-gray-700 dark:text-gray-300">
                <div><strong>File:</strong> <span class="font-mono">${path.basename(filePath)}</span></div>
                <div class="mt-2">${escapeHtml(message)}</div>
            </div>
        </div>
`;
        
        // If new file or needs structure, create full HTML structure
        if (needsStructure) {
            const htmlContent = getHTMLTemplate(folderRoot) + logEntry + '</body></html>';
            fs.writeFileSync(logFile, htmlContent, 'utf8');
        } else {
            // Append to existing file
            fs.writeFileSync(logFile, existingContent + logEntry + '</body></html>', 'utf8');
        }
    } catch (e) {
        // Silently fail - don't log errors
    }
}

// Get widget ID for a file path
function getWidgetId(filePath) {
    if (!contextGlobal) return null;
    const widgetMap = contextGlobal.workspaceState.get('widgetMap', {});
    return widgetMap[filePath] || null;
}

// Save widget ID for a file path
function saveWidgetId(filePath, widgetId) {
    if (!contextGlobal) return;
    const widgetMap = contextGlobal.workspaceState.get('widgetMap', {});
    widgetMap[filePath] = widgetId;
    contextGlobal.workspaceState.update('widgetMap', widgetMap);
}

// Remove widget ID for a file path
function removeWidgetId(filePath) {
    if (!contextGlobal) return;
    const widgetMap = contextGlobal.workspaceState.get('widgetMap', {});
    delete widgetMap[filePath];
    contextGlobal.workspaceState.update('widgetMap', widgetMap);
}

// Get widget_id by widget name using the new endpoint
async function getWidgetIdByName(apiKey, domain, widgetName, filePath = null, folderRoot = null) {
    try {
        const endpoint = `/api/widget/get/json/get-widget-id?widget=${encodeURIComponent(widgetName)}`;
        const response = await makeAPIRequest(apiKey, domain, endpoint, 'GET', null);
        
        // Log the API call
        if (filePath && folderRoot) {
            logAPI(filePath, folderRoot, 'GET_WIDGET_ID', endpoint, { widget: widgetName }, response);
        }
        
        // Handle both numeric status (1/0) and string status ("succes"/"success")
        if (response && ((response.status === 1 || response.status === 'succes' || response.status === 'success') && response.widget_id)) {
            const widgetId = response.widget_id;
            if (filePath && folderRoot) {
                logActivity(filePath, folderRoot, `Widget found: ${widgetName} with ID: ${widgetId}`);
            }
            return widgetId;
        } else if (response && (response.status === 0 || response.status === 'error')) {
            if (filePath && folderRoot) {
                logActivity(filePath, folderRoot, `Widget not found: ${widgetName} - will create new widget`);
            }
            return null;
        } else if (response && response.status === 'error') {
            // API returned error status
            const errorMsg = response.message || 'API request failed';
            if (filePath && folderRoot) {
                logAPI(filePath, folderRoot, 'GET_WIDGET_ID_ERROR', endpoint, { widget: widgetName }, response, new Error(errorMsg));
                logActivity(filePath, folderRoot, `API Error getting widget ID: ${errorMsg}`);
            }
            vscode.window.showErrorMessage(`Widget code loading failed: ${widgetName}`);
            return null;
        }
        return null;
    } catch (error) {
        if (filePath && folderRoot) {
            logAPI(filePath, folderRoot, 'GET_WIDGET_ID_ERROR', `/api/widget/get/json/get-widget-id?widget=${encodeURIComponent(widgetName)}`, { widget: widgetName }, null, error);
            logActivity(filePath, folderRoot, `Error getting widget ID: ${error.message}`);
        }
        vscode.window.showErrorMessage(`Widget code loading failed: ${widgetName}`);
        return null;
    }
}

// Handle file creation - create widget
async function handleFileCreate(uri) {
    const filePath = uri.fsPath;
    
    // Skip log files to prevent infinite loop
    if (path.basename(filePath) === 'extension-logs.html') {
        return;
    }
    
    // Only process PHP files
    if (path.extname(filePath).toLowerCase() !== '.php') {
        return;
    }
    
    // Check if extension is globally enabled
    if (!isExtensionGloballyEnabled()) {
        return;
    }
    
    const settings = getSettingsForFile(filePath);
    
    // If no folder settings found, don't do anything (no logging)
    if (!settings.isFolderSpecific || !settings.folderPath) {
        return;
    }
    
    const enabled = settings.enabled;
    const apiKey = settings.apiKey;
    const domain = settings.domain;
    const folderPath = settings.folderPath;

    // Check if folder is enabled and configured
    if (!enabled) {
        return;
    }
    
    if (!apiKey || !domain) {
        return;
    }
    
    // Ensure get-widget-id widget exists before processing
    await ensureGetWidgetIdExists(apiKey, domain, folderPath);
    
    // Log file creation attempt (log file will be in folder root)
    logActivity(filePath, folderPath, `File creation detected: ${path.basename(filePath)} | Full Path: ${filePath}`);
    
    logActivity(filePath, folderPath, `Extension enabled. API Key: ${apiKey ? 'Set' : 'Not set'}, Domain: ${domain || 'Not set'}`);

    // Small delay to ensure file is fully created
    await new Promise(resolve => setTimeout(resolve, 200));

    // Skip directories
    try {
        const stats = fs.statSync(filePath);
        if (stats.isDirectory()) {
            logActivity(filePath, folderPath, 'Skipping directory');
            return;
        }
    } catch (e) {
        logActivity(filePath, folderPath, `Error checking file stats: ${e.message}`);
        return;
    }

    // Get file name without extension
    const fileName = path.basename(filePath);
    const fileNameWithoutExt = path.basename(filePath, path.extname(filePath));

    try {
        // Check if file is empty first
        let currentFileContent = '';
        try {
            currentFileContent = fs.readFileSync(filePath, 'utf8');
        } catch (e) {
            // File might not exist yet or be unreadable, that's okay
            currentFileContent = '';
        }
        
        const isFileEmpty = !currentFileContent || currentFileContent.trim().length === 0;
        if (isFileEmpty) {
            logActivity(filePath, folderPath, `File is empty - Loading widget code from API`);
        }
        
        // Check if widget exists by name using get-widget-id API
        logActivity(filePath, folderPath, `Checking if widget exists: ${fileNameWithoutExt}`);
        const existingWidgetId = await getWidgetIdByName(apiKey, domain, fileNameWithoutExt, filePath, folderPath);
        
        if (existingWidgetId) {
            // Widget exists, save the ID
            saveWidgetId(filePath, existingWidgetId);
            
            // Always fetch widget data from API first for new/empty files
            if (isFileEmpty) {
                logActivity(filePath, folderPath, `File is empty - Loading widget code from API (ID: ${existingWidgetId})`);
            } else {
                logActivity(filePath, folderPath, `Widget exists (ID: ${existingWidgetId}) - Fetching widget data from API`);
            }
            
            // Show loading spinner while fetching widget data
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Loading widget: ${fileNameWithoutExt}`,
                cancellable: false
            }, async (progress) => {
                progress.report({ increment: 0, message: 'Fetching widget data from API...' });
                
                try {
                    // Get widget data from API
                    progress.report({ increment: 30, message: 'Connecting to API...' });
                    const widgetResponse = await getWidget(apiKey, domain, existingWidgetId);
                    
                    // Log the API call
                    logAPI(filePath, folderPath, 'GET_WIDGET', `/api/v2/data_widgets/get/${existingWidgetId}`, null, widgetResponse);
                    
                    progress.report({ increment: 50, message: 'Processing widget data...' });
                    
                    // Log response structure for debugging
                    logActivity(filePath, folderPath, `API Response received - Status: ${widgetResponse?.status || 'none'}, Has message: ${!!widgetResponse?.message}, Has data: ${!!widgetResponse?.data}`);
                    
                    if (widgetResponse && (widgetResponse.status === 'succes' || widgetResponse.status === 'success' || widgetResponse.status === 1)) {
                        // Extract widget_data, widget_style, and widget_javascript from response
                        let widgetData = '';
                        let widgetStyle = '';
                        let widgetJavascript = '';
                        
                        // Try to extract from message array (message is an array with widget object)
                        if (widgetResponse.message && Array.isArray(widgetResponse.message) && widgetResponse.message.length > 0) {
                            const widget = widgetResponse.message[0];
                            widgetData = widget.widget_data || '';
                            widgetStyle = widget.widget_style || '';
                            widgetJavascript = widget.widget_javascript || '';
                            logActivity(filePath, folderPath, `Extracted from message array - HTML: ${widgetData.length} chars, CSS: ${widgetStyle.length} chars, JS: ${widgetJavascript.length} chars`);
                        }
                        // Try to extract from message object (if it's not an array)
                        else if (widgetResponse.message && typeof widgetResponse.message === 'object' && !Array.isArray(widgetResponse.message)) {
                            widgetData = widgetResponse.message.widget_data || '';
                            widgetStyle = widgetResponse.message.widget_style || '';
                            widgetJavascript = widgetResponse.message.widget_javascript || '';
                            logActivity(filePath, folderPath, `Extracted from message object - HTML: ${widgetData.length} chars, CSS: ${widgetStyle.length} chars, JS: ${widgetJavascript.length} chars`);
                        }
                        // Try to extract from data object
                        else if (widgetResponse.data) {
                            widgetData = widgetResponse.data.widget_data || '';
                            widgetStyle = widgetResponse.data.widget_style || '';
                            widgetJavascript = widgetResponse.data.widget_javascript || '';
                            logActivity(filePath, folderPath, `Extracted from data object - HTML: ${widgetData.length} chars, CSS: ${widgetStyle.length} chars, JS: ${widgetJavascript.length} chars`);
                        }
                        // Fallback to direct properties
                        else {
                            widgetData = widgetResponse.widget_data || '';
                            widgetStyle = widgetResponse.widget_style || '';
                            widgetJavascript = widgetResponse.widget_javascript || '';
                            logActivity(filePath, folderPath, `Extracted from direct properties - HTML: ${widgetData.length} chars, CSS: ${widgetStyle.length} chars, JS: ${widgetJavascript.length} chars`);
                        }
                        
                        logActivity(filePath, folderPath, `Widget data fetched - HTML: ${widgetData.length} chars, CSS: ${widgetStyle.length} chars, JS: ${widgetJavascript.length} chars`);
                        
                        // Only proceed if we have at least some content
                        if (widgetData.length === 0 && widgetStyle.length === 0 && widgetJavascript.length === 0) {
                            logActivity(filePath, folderPath, `Warning: All widget sections are empty - Response structure may be unexpected`);
                            logActivity(filePath, folderPath, `Response keys: ${Object.keys(widgetResponse).join(', ')}`);
                            if (widgetResponse.message) {
                                logActivity(filePath, folderPath, `Message keys: ${Object.keys(widgetResponse.message).join(', ')}`);
                            }
                        }
                        
                        progress.report({ increment: 70, message: 'Combining sections...' });
                        
                        // Combine all sections with separators
                        const combinedContent = combineFileContent(widgetData, widgetStyle, widgetJavascript);
                        
                        // Ensure we have content to write
                        if (!combinedContent || combinedContent.trim().length === 0) {
                            logActivity(filePath, folderPath, `Error: Combined content is empty - Cannot write to file`);
                            progress.report({ increment: 100, message: 'Failed - No content' });
                            vscode.window.showErrorMessage(`Failed to load widget code: No content received from API`);
                            return;
                        }
                        
                        progress.report({ increment: 85, message: 'Writing to file...' });
                        
                        // Write to file with error handling
                        try {
                            fs.writeFileSync(filePath, combinedContent, 'utf8');
                            logActivity(filePath, folderPath, `Widget code written to file: ${fileName} (${combinedContent.length} chars)`);
                        } catch (writeError) {
                            logActivity(filePath, folderPath, `Error writing file: ${writeError.message}`);
                            progress.report({ increment: 100, message: 'Failed - Write error' });
                            vscode.window.showErrorMessage(`Failed to write widget code to file: ${writeError.message}`);
                            return;
                        }
                        
                        progress.report({ increment: 95, message: 'Verifying file...' });
                        
                        // Verify the file was written correctly
                        await new Promise(resolve => setTimeout(resolve, 200)); // Small delay to ensure file is written
                        let verifyContent = '';
                        try {
                            verifyContent = fs.readFileSync(filePath, 'utf8');
                            if (verifyContent === combinedContent) {
                                logActivity(filePath, folderPath, `File verified successfully - Content matches widget data`);
                                progress.report({ increment: 100, message: 'Complete!' });
                                vscode.window.showInformationMessage(`Widget code loaded for ${fileNameWithoutExt}`);
                            } else {
                                logActivity(filePath, folderPath, `Warning: File content verification failed - Expected ${combinedContent.length} chars, got ${verifyContent.length} chars`);
                                progress.report({ increment: 100, message: 'Complete (with warnings)' });
                                vscode.window.showWarningMessage(`Widget code loaded for ${fileNameWithoutExt} but verification failed`);
                            }
                        } catch (e) {
                            logActivity(filePath, folderPath, `Error verifying file: ${e.message}`);
                            progress.report({ increment: 100, message: 'Complete (verification error)' });
                        }
                        
                        return; // Don't update widget, we just loaded the code into file
                    } else {
                        progress.report({ increment: 100, message: 'Failed' });
                        const statusInfo = widgetResponse ? `Status: ${widgetResponse.status || 'undefined'}, Type: ${typeof widgetResponse.status}` : 'No response';
                        logActivity(filePath, folderPath, `Failed to fetch widget data - ${statusInfo}`);
                        if (widgetResponse) {
                            logActivity(filePath, folderPath, `Response keys: ${Object.keys(widgetResponse).join(', ')}`);
                        }
                    }
                } catch (e) {
                    progress.report({ increment: 100, message: 'Error occurred' });
                    logActivity(filePath, folderPath, `Error fetching widget code: ${e.message}`);
                    logAPI(filePath, folderPath, 'GET_WIDGET_ERROR', `/api/v2/data_widgets/get/${existingWidgetId}`, null, null, e);
                }
            });
            
            // If we couldn't load widget data, read current file content and update widget
            let fileContent = '';
            try {
                fileContent = fs.readFileSync(filePath, 'utf8');
            } catch (e) {
                logActivity(filePath, folderPath, `Error reading file: ${e.message}`);
                return;
            }
            
            logActivity(filePath, folderPath, `Widget found with ID: ${existingWidgetId} - Updating with file content`);
            
            // Show progress for widget update
            await vscode.window.withProgress({
                location: vscode.ProgressLocation.Notification,
                title: `Updating widget: ${fileNameWithoutExt}`,
                cancellable: false
            }, async (progress) => {
                progress.report({ increment: 0, message: 'Parsing file content...' });
                
                // Parse file content to split into HTML, CSS, and JavaScript
                const parsed = parseFileContent(fileContent);
                
                // If no separators found, get existing CSS and JS from widget
                let finalHtml = parsed.html || '';
                let finalCss = parsed.css || '';
                let finalJs = parsed.js || '';
                
                logActivity(filePath, folderPath, `Parsed content - HTML: ${finalHtml.length} chars, CSS: ${finalCss.length} chars, JS: ${finalJs.length} chars`);
                
                if (!parsed.hasSeparators) {
                    progress.report({ increment: 20, message: 'Getting existing CSS and JS from widget...' });
                    logActivity(filePath, folderPath, `No separators found - Getting existing CSS and JS from widget`);
                    try {
                        const widgetResponse = await getWidget(apiKey, domain, existingWidgetId);
                        if (widgetResponse && (widgetResponse.status === 'succes' || widgetResponse.status === 'success')) {
                            // Try to extract from message array (message is an array with widget object)
                            if (widgetResponse.message && Array.isArray(widgetResponse.message) && widgetResponse.message.length > 0) {
                                const widget = widgetResponse.message[0];
                                finalCss = widget.widget_style || '';
                                finalJs = widget.widget_javascript || '';
                            }
                            // Try to extract from message object (if it's not an array)
                            else if (widgetResponse.message && typeof widgetResponse.message === 'object' && !Array.isArray(widgetResponse.message)) {
                                finalCss = widgetResponse.message.widget_style || '';
                                finalJs = widgetResponse.message.widget_javascript || '';
                            } else if (widgetResponse.data) {
                                finalCss = widgetResponse.data.widget_style || '';
                                finalJs = widgetResponse.data.widget_javascript || '';
                            } else {
                                finalCss = widgetResponse.widget_style || '';
                                finalJs = widgetResponse.widget_javascript || '';
                            }
                        }
                    } catch (e) {
                        logActivity(filePath, folderPath, `Error getting existing CSS/JS: ${e.message}`);
                    }
                }
                
                // Ensure JavaScript is always a string (never undefined or null)
                finalJs = finalJs || '';
                
                logActivity(filePath, folderPath, `Final content before send - HTML: ${finalHtml.length} chars, CSS: ${finalCss.length} chars, JS: ${finalJs.length} chars`);
                
                progress.report({ increment: 50, message: 'Sending update to API...' });
                
                const updateResponse = await updateWidget(apiKey, domain, {
                    widget_id: existingWidgetId,
                    widget_name: fileNameWithoutExt,
                    widget_data: finalHtml,
                    widget_style: finalCss,
                    widget_javascript: finalJs
                });
                
                logAPI(filePath, folderPath, 'UPDATE_WIDGET', '/api/v2/data_widgets/update', {
                    widget_id: existingWidgetId,
                    widget_name: fileNameWithoutExt
                }, updateResponse);
                
                progress.report({ increment: 80, message: 'Processing response...' });
                
                // Check if response is success (handle both 'succes' and 'success', and message as object)
                if (updateResponse && (updateResponse.status === 'succes' || updateResponse.status === 'success')) {
                    progress.report({ increment: 100, message: 'Complete!' });
                    logActivity(filePath, folderPath, `Widget updated successfully for ${fileName} (ID: ${existingWidgetId})`);
                    vscode.window.showInformationMessage(`${fileNameWithoutExt} has been updated`);
                } else if (updateResponse && (updateResponse.status === 'success' || updateResponse.status === 'succes') && updateResponse.message && typeof updateResponse.message === 'object') {
                    // This is actually a success response with message object
                    progress.report({ increment: 100, message: 'Complete!' });
                    logActivity(filePath, folderPath, `Widget updated successfully for ${fileName} (ID: ${existingWidgetId})`);
                    vscode.window.showInformationMessage(`${fileNameWithoutExt} has been updated`);
                } else {
                    progress.report({ increment: 100, message: 'Error occurred' });
                    // Extract error message properly
                    let errorMsg = 'Unknown error';
                    if (updateResponse?.message) {
                        if (typeof updateResponse.message === 'string') {
                            errorMsg = updateResponse.message;
                        } else if (typeof updateResponse.message === 'object') {
                            errorMsg = JSON.stringify(updateResponse.message);
                        }
                    } else if (updateResponse?.error) {
                        errorMsg = typeof updateResponse.error === 'string' ? updateResponse.error : JSON.stringify(updateResponse.error);
                    } else if (updateResponse) {
                        errorMsg = JSON.stringify(updateResponse);
                    }
                    
                    // If update failed, try to create the widget instead
                    if (errorMsg.includes('Bad Request') || errorMsg.includes('Invalid API request') || errorMsg.includes('not found')) {
                        logActivity(filePath, folderPath, `Update failed, trying to create widget instead: ${fileNameWithoutExt}`);
                        setFileStatus(filePath, 'pending');
                        
                        // Parse file content to split into HTML, CSS, and JavaScript
                        const parsed = parseFileContent(fileContent);
                        
                        const createResponse = await createWidget(apiKey, domain, {
                            widget_name: fileNameWithoutExt,
                            widget_data: parsed.html || '',
                            widget_style: parsed.css || '',
                            widget_javascript: parsed.js || ''
                        });
                        
                        logAPI(filePath, folderPath, 'CREATE_WIDGET', '/api/v2/data_widgets/create', {
                            widget_name: fileNameWithoutExt
                        }, createResponse);
                        
                        if (createResponse && (createResponse.status === 'succes' || createResponse.status === 'success')) {
                            let newWidgetId = null;
                            if (createResponse.data && createResponse.data.widget_id) {
                                newWidgetId = createResponse.data.widget_id;
                            } else if (createResponse.message && typeof createResponse.message === 'object' && createResponse.message.widget_id) {
                                newWidgetId = createResponse.message.widget_id;
                            } else if (createResponse.widget_id) {
                                newWidgetId = createResponse.widget_id;
                            }
                            
                            if (newWidgetId) {
                                saveWidgetId(filePath, newWidgetId);
                                setFileStatus(filePath, 'synced');
                                logActivity(filePath, folderPath, `Widget created successfully for ${fileName} (ID: ${newWidgetId})`);
                                vscode.window.showInformationMessage(`New widget ${fileNameWithoutExt} has been created`);
                            } else {
                                // Try to get the widget ID again after creation
                                await new Promise(resolve => setTimeout(resolve, 500));
                                const foundId = await getWidgetIdByName(apiKey, domain, fileNameWithoutExt, filePath, folderPath);
                                if (foundId) {
                                    saveWidgetId(filePath, foundId);
                                    setFileStatus(filePath, 'synced');
                                    logActivity(filePath, folderPath, `Widget found after creation with ID: ${foundId}`);
                                    vscode.window.showInformationMessage(`New widget ${fileNameWithoutExt} has been created`);
                                } else {
                                    setFileStatus(filePath, 'error');
                                    logActivity(filePath, folderPath, `Widget created but widget_id not found in response. Check extension-logs.html for details.`);
                                    vscode.window.showWarningMessage(`Widget created for ${fileNameWithoutExt} but widget_id not found. Check extension-logs.html for details.`);
                                }
                            }
                        } else {
                            setFileStatus(filePath, 'error');
                            let createErrorMsg = 'Unknown error';
                            if (createResponse?.message) {
                                createErrorMsg = typeof createResponse.message === 'string' ? createResponse.message : JSON.stringify(createResponse.message);
                            } else if (createResponse?.error) {
                                createErrorMsg = typeof createResponse.error === 'string' ? createResponse.error : JSON.stringify(createResponse.error);
                            }
                            logActivity(filePath, folderPath, `Failed to create widget: ${createErrorMsg}`);
                            vscode.window.showErrorMessage(`Widget creating failed: ${fileNameWithoutExt}`);
                        }
                    } else {
                        logActivity(filePath, folderPath, `Failed to update widget: ${errorMsg}`);
                        setFileStatus(filePath, 'error');
                        logAPI(filePath, folderPath, 'UPDATE_WIDGET_ERROR', '/api/v2/data_widgets/update', {
                            widget_id: existingWidgetId,
                            widget_name: fileNameWithoutExt
                        }, updateResponse, new Error(errorMsg));
                        vscode.window.showErrorMessage(`Widget update failed: ${fileNameWithoutExt}`);
                    }
                }
            });
        } else {
            // Widget doesn't exist, create new one with default PHP code
            logActivity(filePath, folderPath, `Widget not found - Creating new widget for: ${fileNameWithoutExt}`);
            
            // Parse file content if it exists, otherwise use default code
            let htmlContent = '';
            let cssContent = '';
            let jsContent = '';
            
            if (fileContent && fileContent.trim() !== '') {
                const parsed = parseFileContent(fileContent);
                htmlContent = parsed.html || '';
                cssContent = parsed.css || '';
                jsContent = parsed.js || '';
                logActivity(filePath, folderPath, `Parsed content for create - HTML: ${htmlContent.length} chars, CSS: ${cssContent.length} chars, JS: ${jsContent.length} chars`);
            } else {
                // Use default code and create file with separators
                htmlContent = getDefaultWidgetCode();
                cssContent = '';
                jsContent = '';
                
                // Write file with separators for new widget
                const combinedContent = combineFileContent(htmlContent, cssContent, jsContent);
                fs.writeFileSync(filePath, combinedContent, 'utf8');
                logActivity(filePath, folderPath, `New file created with separator structure for: ${fileName}`);
                
                // Verify the file was written correctly
                await new Promise(resolve => setTimeout(resolve, 200)); // Small delay to ensure file is written
                try {
                    const verifyContent = fs.readFileSync(filePath, 'utf8');
                    if (verifyContent === combinedContent) {
                        logActivity(filePath, folderPath, `File verified successfully - Separator structure confirmed`);
                    } else {
                        logActivity(filePath, folderPath, `Warning: File content verification failed - Content mismatch`);
                    }
                } catch (e) {
                    logActivity(filePath, folderPath, `Error verifying file: ${e.message}`);
                }
            }
            
            const widgetResponse = await createWidget(apiKey, domain, {
                widget_name: fileNameWithoutExt,
                widget_data: htmlContent,
                widget_style: cssContent,
                widget_javascript: jsContent
            });
            
            logAPI(filePath, folderPath, 'CREATE_WIDGET', '/api/v2/data_widgets/create', {
                widget_name: fileNameWithoutExt
            }, widgetResponse);

            if (widgetResponse && (widgetResponse.status === 'succes' || widgetResponse.status === 'success')) {
                // Extract widget_id from response
                let widgetId = null;
                if (widgetResponse.data && widgetResponse.data.widget_id) {
                    widgetId = widgetResponse.data.widget_id;
                } else if (widgetResponse.message && typeof widgetResponse.message === 'object' && widgetResponse.message.widget_id) {
                    widgetId = widgetResponse.message.widget_id;
                } else if (widgetResponse.widget_id) {
                    widgetId = widgetResponse.widget_id;
                }

                if (widgetId) {
                    saveWidgetId(filePath, widgetId);
                    logActivity(filePath, folderPath, `Widget created successfully for ${fileName} (ID: ${widgetId})`);
                    vscode.window.showInformationMessage(`New widget ${fileNameWithoutExt} has been created`);
                } else {
                    // Try to get the widget ID again after creation
                    await new Promise(resolve => setTimeout(resolve, 500));
                    const foundId = await getWidgetIdByName(apiKey, domain, fileNameWithoutExt, filePath, folderPath);
                    if (foundId) {
                        widgetId = foundId;
                        saveWidgetId(filePath, widgetId);
                        logActivity(filePath, folderPath, `Widget found after creation with ID: ${widgetId}`);
                        vscode.window.showInformationMessage(`New widget ${fileNameWithoutExt} has been created`);
                    } else {
                        logActivity(filePath, folderPath, `Widget created but widget_id not found in response. Check extension-logs.html for details.`);
                        vscode.window.showWarningMessage(`Widget created for ${fileNameWithoutExt} but widget_id not found. Check extension-logs.html for details.`);
                    }
                }
            } else {
                // Extract error message properly
                let errorMsg = 'Unknown error';
                if (widgetResponse?.message) {
                    if (typeof widgetResponse.message === 'string') {
                        errorMsg = widgetResponse.message;
                    } else if (typeof widgetResponse.message === 'object') {
                        errorMsg = JSON.stringify(widgetResponse.message);
                    }
                } else if (widgetResponse?.error) {
                    errorMsg = typeof widgetResponse.error === 'string' ? widgetResponse.error : JSON.stringify(widgetResponse.error);
                } else if (widgetResponse) {
                    errorMsg = JSON.stringify(widgetResponse);
                }
                
                logActivity(filePath, folderPath, `Failed to create widget: ${errorMsg}`);
                logAPI(filePath, folderPath, 'CREATE_WIDGET_ERROR', '/api/v2/data_widgets/create', {
                    widget_name: fileNameWithoutExt
                }, widgetResponse, new Error(errorMsg));
                vscode.window.showErrorMessage(`Widget creating failed: ${fileNameWithoutExt}`);
            }
        }
    } catch (error) {
        const fileNameWithoutExt = path.basename(filePath, path.extname(filePath));
        logActivity(filePath, folderPath, `Error in handleFileCreate: ${error.message}`);
        logAPI(filePath, folderPath, 'CREATE_WIDGET_ERROR', '/api/v2/data_widgets/create', null, null, error);
        vscode.window.showErrorMessage(`Widget creating failed: ${fileNameWithoutExt}`);
    }
}

// Handle file changes - update widget
async function handleFileChange(uri) {
    const filePath = uri.fsPath;
    
    // Skip log files to prevent infinite loop
    if (path.basename(filePath) === 'extension-logs.html') {
        return;
    }
    
    // Only process PHP files
    if (path.extname(filePath).toLowerCase() !== '.php') {
        return;
    }
    
    // Check if extension is globally enabled
    if (!isExtensionGloballyEnabled()) {
        return;
    }
    
    const settings = getSettingsForFile(filePath);
    
    // If no folder settings found, don't do anything (no logging)
    if (!settings.isFolderSpecific || !settings.folderPath) {
        return;
    }
    
    const enabled = settings.enabled;
    const apiKey = settings.apiKey;
    const domain = settings.domain;
    const folderPath = settings.folderPath;

    // Check if folder is enabled and configured
    if (!enabled || !apiKey || !domain) {
        return;
    }

    // Check if last save was within 10 seconds to prevent frequent updates
    const now = Date.now();
    const lastSaveTime = lastSaveTimeMap.get(filePath) || 0;
    const timeSinceLastSave = now - lastSaveTime;
    
    if (timeSinceLastSave < 10000) {
        // Less than 10 seconds since last save, skip this update
        return;
    }
    
    // Update last save time
    lastSaveTimeMap.set(filePath, now);

    // Ensure get-widget-id widget exists before processing
    await ensureGetWidgetIdExists(apiKey, domain, folderPath);

    const fileName = path.basename(filePath);
    const fileNameWithoutExt = path.basename(filePath, path.extname(filePath));
    let widgetId = getWidgetId(filePath);

    // Small delay to ensure file is fully saved
    await new Promise(resolve => setTimeout(resolve, 300));

    // Read file content
    let fileContent = '';
    try {
        fileContent = fs.readFileSync(filePath, 'utf8');
    } catch (e) {
        console.error('Error reading file:', e);
        return;
    }

    try {
        // Check if widget exists by name
        logActivity(filePath, folderPath, `File updated: ${fileName} - Checking for existing widget: ${fileNameWithoutExt}`);
        
    // Check if widget exists by name
    if (!widgetId) {
        logActivity(filePath, folderPath, `No stored widget ID, searching for widget: ${fileNameWithoutExt}`);
        widgetId = await getWidgetIdByName(apiKey, domain, fileNameWithoutExt, filePath, folderPath);
        if (widgetId) {
            saveWidgetId(filePath, widgetId);
            logActivity(filePath, folderPath, `Found widget ID: ${widgetId} for ${fileNameWithoutExt}`);
        }
    }

    if (widgetId) {
        // Widget exists, update it with file content
        logActivity(filePath, folderPath, `Widget found with ID: ${widgetId} - Updating widget`);
        
        // Show progress for widget update
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Updating widget: ${fileNameWithoutExt}`,
            cancellable: false
        }, async (progress) => {
            progress.report({ increment: 0, message: 'Parsing file content...' });
            
            // Parse file content to split into HTML, CSS, and JavaScript
            const parsed = parseFileContent(fileContent);
            
            // If no separators found, get existing CSS and JS from widget
            let finalHtml = parsed.html || '';
            let finalCss = parsed.css || '';
            let finalJs = parsed.js || '';
            
            logActivity(filePath, folderPath, `Parsed content - HTML: ${finalHtml.length} chars, CSS: ${finalCss.length} chars, JS: ${finalJs.length} chars`);
            
            if (!parsed.hasSeparators) {
                progress.report({ increment: 20, message: 'Getting existing CSS and JS from widget...' });
                logActivity(filePath, folderPath, `No separators found - Getting existing CSS and JS from widget`);
                try {
                    const widgetResponse = await getWidget(apiKey, domain, widgetId);
                    if (widgetResponse && (widgetResponse.status === 'succes' || widgetResponse.status === 'success')) {
                        // Try to extract from message array (message is an array with widget object)
                        if (widgetResponse.message && Array.isArray(widgetResponse.message) && widgetResponse.message.length > 0) {
                            const widget = widgetResponse.message[0];
                            finalCss = widget.widget_style || '';
                            finalJs = widget.widget_javascript || '';
                        }
                        // Try to extract from message object (if it's not an array)
                        else if (widgetResponse.message && typeof widgetResponse.message === 'object' && !Array.isArray(widgetResponse.message)) {
                            finalCss = widgetResponse.message.widget_style || '';
                            finalJs = widgetResponse.message.widget_javascript || '';
                        } else if (widgetResponse.data) {
                            finalCss = widgetResponse.data.widget_style || '';
                            finalJs = widgetResponse.data.widget_javascript || '';
                        } else {
                            finalCss = widgetResponse.widget_style || '';
                            finalJs = widgetResponse.widget_javascript || '';
                        }
                    }
                } catch (e) {
                    logActivity(filePath, folderPath, `Error getting existing CSS/JS: ${e.message}`);
                }
            }
            
            // Ensure JavaScript is always a string (never undefined or null)
            finalJs = finalJs || '';
            
            logActivity(filePath, folderPath, `Final content before send - HTML: ${finalHtml.length} chars, CSS: ${finalCss.length} chars, JS: ${finalJs.length} chars`);
            
            progress.report({ increment: 50, message: 'Sending update to API...' });
            
            const widgetResponse = await updateWidget(apiKey, domain, {
                widget_id: widgetId,
                widget_name: fileNameWithoutExt,
                widget_data: finalHtml,
                widget_style: finalCss,
                widget_javascript: finalJs
            });

            logAPI(filePath, folderPath, 'UPDATE_WIDGET', '/api/v2/data_widgets/update', {
                widget_id: widgetId,
                widget_name: fileNameWithoutExt
            }, widgetResponse);

            progress.report({ increment: 80, message: 'Processing response...' });

            // Check if response is success (handle both 'succes' and 'success', and message as object)
            if (widgetResponse && (widgetResponse.status === 'succes' || widgetResponse.status === 'success')) {
                progress.report({ increment: 100, message: 'Complete!' });
                logActivity(filePath, folderPath, `Widget updated successfully for ${fileName} (ID: ${widgetId})`);
                vscode.window.showInformationMessage(`${fileNameWithoutExt} has been updated`);
            } else if (widgetResponse && (widgetResponse.status === 'success' || widgetResponse.status === 'succes') && widgetResponse.message && typeof widgetResponse.message === 'object') {
                // This is actually a success response with message object
                progress.report({ increment: 100, message: 'Complete!' });
                logActivity(filePath, folderPath, `Widget updated successfully for ${fileName} (ID: ${widgetId})`);
                vscode.window.showInformationMessage(`${fileNameWithoutExt} has been updated`);
            } else {
                progress.report({ increment: 100, message: 'Error occurred' });
                // Extract error message properly
                let errorMsg = 'Unknown error';
                if (widgetResponse?.message) {
                    if (typeof widgetResponse.message === 'string') {
                        errorMsg = widgetResponse.message;
                    } else if (typeof widgetResponse.message === 'object') {
                        errorMsg = JSON.stringify(widgetResponse.message);
                    }
                } else if (widgetResponse?.error) {
                    errorMsg = typeof widgetResponse.error === 'string' ? widgetResponse.error : JSON.stringify(widgetResponse.error);
                } else if (widgetResponse) {
                    errorMsg = JSON.stringify(widgetResponse);
                }
                
                // If update failed, try to create the widget instead
                if (errorMsg.includes('Bad Request') || errorMsg.includes('Invalid API request') || errorMsg.includes('not found')) {
                    logActivity(filePath, folderPath, `Update failed, trying to create widget instead: ${fileNameWithoutExt}`);
                    setFileStatus(filePath, 'pending');
                    
                    // Parse file content to split into HTML, CSS, and JavaScript
                    const parsed = parseFileContent(fileContent);
                    
                    const createResponse = await createWidget(apiKey, domain, {
                        widget_name: fileNameWithoutExt,
                        widget_data: parsed.html || '',
                        widget_style: parsed.css || '',
                        widget_javascript: parsed.js || ''
                    });
                    
                    logAPI(filePath, folderPath, 'CREATE_WIDGET', '/api/v2/data_widgets/create', {
                        widget_name: fileNameWithoutExt
                    }, createResponse);
                    
                    if (createResponse && (createResponse.status === 'succes' || createResponse.status === 'success')) {
                        let newWidgetId = null;
                        if (createResponse.data && createResponse.data.widget_id) {
                            newWidgetId = createResponse.data.widget_id;
                        } else if (createResponse.message && typeof createResponse.message === 'object' && createResponse.message.widget_id) {
                            newWidgetId = createResponse.message.widget_id;
                        } else if (createResponse.widget_id) {
                            newWidgetId = createResponse.widget_id;
                        }
                        
                        if (newWidgetId) {
                            saveWidgetId(filePath, newWidgetId);
                            setFileStatus(filePath, 'synced');
                            logActivity(filePath, folderPath, `Widget created successfully for ${fileName} (ID: ${newWidgetId})`);
                            vscode.window.showInformationMessage(`New widget ${fileNameWithoutExt} has been created`);
                        } else {
                            // Try to get the widget ID again after creation
                            await new Promise(resolve => setTimeout(resolve, 500));
                            const foundId = await getWidgetIdByName(apiKey, domain, fileNameWithoutExt, filePath, folderPath);
                            if (foundId) {
                                saveWidgetId(filePath, foundId);
                                setFileStatus(filePath, 'synced');
                                logActivity(filePath, folderPath, `Widget found after creation with ID: ${foundId}`);
                                vscode.window.showInformationMessage(`New widget ${fileNameWithoutExt} has been created`);
                            } else {
                                setFileStatus(filePath, 'error');
                                logActivity(filePath, folderPath, `Widget created but widget_id not found in response. Check extension-logs.html for details.`);
                                vscode.window.showWarningMessage(`Widget created for ${fileNameWithoutExt} but widget_id not found. Check extension-logs.html for details.`);
                            }
                        }
                    } else {
                        setFileStatus(filePath, 'error');
                        let createErrorMsg = 'Unknown error';
                        if (createResponse?.message) {
                            createErrorMsg = typeof createResponse.message === 'string' ? createResponse.message : JSON.stringify(createResponse.message);
                        } else if (createResponse?.error) {
                            createErrorMsg = typeof createResponse.error === 'string' ? createResponse.error : JSON.stringify(createResponse.error);
                        }
                        logActivity(filePath, folderPath, `Failed to create widget: ${createErrorMsg}`);
                        vscode.window.showErrorMessage(`Widget creating failed: ${fileNameWithoutExt}`);
                    }
                } else {
                    logActivity(filePath, folderPath, `Failed to update widget: ${errorMsg}`);
                    setFileStatus(filePath, 'error');
                    logAPI(filePath, folderPath, 'UPDATE_WIDGET_ERROR', '/api/v2/data_widgets/update', {
                        widget_id: widgetId,
                        widget_name: fileNameWithoutExt
                    }, widgetResponse, new Error(errorMsg));
                    vscode.window.showErrorMessage(`Widget update failed: ${fileNameWithoutExt}`);
                }
            }
        });
    } else {
        // Widget doesn't exist, create one with default PHP code
        logActivity(filePath, folderPath, `No widget found, creating new widget for: ${fileNameWithoutExt}`);
        
        // Parse file content if it exists, otherwise use default code
        let htmlContent = '';
        let cssContent = '';
        let jsContent = '';
        
        if (fileContent && fileContent.trim() !== '') {
            const parsed = parseFileContent(fileContent);
            htmlContent = parsed.html || '';
            cssContent = parsed.css || '';
            jsContent = parsed.js || '';
            logActivity(filePath, folderPath, `Parsed content for create - HTML: ${htmlContent.length} chars, CSS: ${cssContent.length} chars, JS: ${jsContent.length} chars`);
        } else {
            // Use default code and create file with separators
            htmlContent = getDefaultWidgetCode();
            cssContent = '';
            jsContent = '';
            
            // Write file with separators for new widget
            const combinedContent = combineFileContent(htmlContent, cssContent, jsContent);
            fs.writeFileSync(filePath, combinedContent, 'utf8');
            logActivity(filePath, folderPath, `New file created with separator structure for: ${fileName}`);
            
            // Verify the file was written correctly
            await new Promise(resolve => setTimeout(resolve, 200)); // Small delay to ensure file is written
            try {
                const verifyContent = fs.readFileSync(filePath, 'utf8');
                if (verifyContent === combinedContent) {
                    logActivity(filePath, folderPath, `File verified successfully - Separator structure confirmed`);
                } else {
                    logActivity(filePath, folderPath, `Warning: File content verification failed - Content mismatch`);
                }
            } catch (e) {
                logActivity(filePath, folderPath, `Error verifying file: ${e.message}`);
            }
        }
        
        const widgetResponse = await createWidget(apiKey, domain, {
            widget_name: fileNameWithoutExt,
            widget_data: htmlContent,
            widget_style: cssContent,
            widget_javascript: jsContent
        });
        
        logAPI(filePath, folderPath, 'CREATE_WIDGET', '/api/v2/data_widgets/create', {
            widget_name: fileNameWithoutExt
        }, widgetResponse);

        if (widgetResponse && (widgetResponse.status === 'succes' || widgetResponse.status === 'success')) {
            // Extract widget_id from response
            let newWidgetId = null;
            if (widgetResponse.data && widgetResponse.data.widget_id) {
                newWidgetId = widgetResponse.data.widget_id;
            } else if (widgetResponse.message && typeof widgetResponse.message === 'object' && widgetResponse.message.widget_id) {
                newWidgetId = widgetResponse.message.widget_id;
            } else if (widgetResponse.widget_id) {
                newWidgetId = widgetResponse.widget_id;
            }

            if (newWidgetId) {
                saveWidgetId(filePath, newWidgetId);
                setFileStatus(filePath, 'synced');
                logActivity(filePath, folderPath, `Widget created successfully for ${fileName} (ID: ${newWidgetId})`);
                vscode.window.showInformationMessage(`New widget ${fileNameWithoutExt} has been created`);
            } else {
                // Try to get the widget ID again after creation
                await new Promise(resolve => setTimeout(resolve, 500));
                const foundId = await getWidgetIdByName(apiKey, domain, fileNameWithoutExt, filePath, folderPath);
                if (foundId) {
                    saveWidgetId(filePath, foundId);
                    setFileStatus(filePath, 'synced');
                    logActivity(filePath, folderPath, `Widget found after creation with ID: ${foundId}`);
                    vscode.window.showInformationMessage(`New widget ${fileNameWithoutExt} has been created`);
                } else {
                    setFileStatus(filePath, 'error');
                    logActivity(filePath, folderPath, `Widget created but widget_id not found in response. Check extension-logs.html for details.`);
                    vscode.window.showWarningMessage(`Widget created for ${fileNameWithoutExt} but widget_id not found. Check extension-logs.html for details.`);
                }
            }
        } else {
                // Extract error message properly
                let errorMsg = 'Unknown error';
                if (widgetResponse?.message) {
                    if (typeof widgetResponse.message === 'string') {
                        errorMsg = widgetResponse.message;
                    } else if (typeof widgetResponse.message === 'object') {
                        errorMsg = JSON.stringify(widgetResponse.message);
                    }
                } else if (widgetResponse?.error) {
                    errorMsg = typeof widgetResponse.error === 'string' ? widgetResponse.error : JSON.stringify(widgetResponse.error);
                } else if (widgetResponse) {
                    errorMsg = JSON.stringify(widgetResponse);
                }
                
                logActivity(filePath, folderPath, `Failed to create widget: ${errorMsg}`);
                logAPI(filePath, folderPath, 'CREATE_WIDGET_ERROR', '/api/v2/data_widgets/create', {
                    widget_name: fileNameWithoutExt
                }, widgetResponse, new Error(errorMsg));
                vscode.window.showErrorMessage(`Widget creating failed: ${fileNameWithoutExt}`);
            }
    }
    } catch (error) {
        const fileNameWithoutExt = path.basename(filePath, path.extname(filePath));
        setFileStatus(filePath, 'error');
        logActivity(filePath, folderPath, `Error updating widget: ${error.message}`);
        logAPI(filePath, folderPath, 'UPDATE_WIDGET_ERROR', '/api/v2/data_widgets/update', {
            widget_id: widgetId,
            widget_name: fileNameWithoutExt
        }, null, error);
        vscode.window.showErrorMessage(`Widget update failed: ${fileNameWithoutExt}`);
    }
}

// Handle file rename - update widget name
async function handleFileRename(oldUri, newUri) {
    const oldFilePath = oldUri.fsPath;
    const newFilePath = newUri.fsPath;
    
    // Skip log files
    if (path.basename(newFilePath) === 'extension-logs.html') {
        return;
    }
    
    // Only process PHP files
    if (path.extname(newFilePath).toLowerCase() !== '.php') {
        return;
    }
    
    // Check if extension is globally enabled
    if (!isExtensionGloballyEnabled()) {
        return;
    }
    
    const settings = getSettingsForFile(newFilePath);
    
    if (!settings.isFolderSpecific || !settings.folderPath) {
        return;
    }
    
    const enabled = settings.enabled;
    const apiKey = settings.apiKey;
    const domain = settings.domain;
    const folderPath = settings.folderPath;
    
    if (!enabled || !apiKey || !domain) {
        return;
    }
    
    // Get widget ID from old file path
    const widgetId = getWidgetId(oldFilePath);
    
    if (!widgetId) {
        return;
    }
    
    // Get new file name without extension
    const newFileNameWithoutExt = path.basename(newFilePath, path.extname(newFilePath));
    
    // Update widget name
    try {
        logActivity(newFilePath, folderPath, `File renamed from ${path.basename(oldFilePath)} to ${path.basename(newFilePath)} - Updating widget name`);
        
        // Read current file content
        let fileContent = '';
        try {
            fileContent = fs.readFileSync(newFilePath, 'utf8');
        } catch (e) {
            logActivity(newFilePath, folderPath, `Error reading file: ${e.message}`);
            return;
        }
        
        // Parse file content
        const parsed = parseFileContent(fileContent);
        
        // If no separators found, get existing CSS and JS from widget
        let finalHtml = parsed.html || '';
        let finalCss = parsed.css || '';
        let finalJs = parsed.js || '';
        
        logActivity(newFilePath, folderPath, `Parsed content for rename - HTML: ${finalHtml.length} chars, CSS: ${finalCss.length} chars, JS: ${finalJs.length} chars`);
        
        if (!parsed.hasSeparators) {
            try {
                const widgetResponse = await getWidget(apiKey, domain, widgetId);
                if (widgetResponse && (widgetResponse.status === 'succes' || widgetResponse.status === 'success')) {
                    if (widgetResponse.message && Array.isArray(widgetResponse.message) && widgetResponse.message.length > 0) {
                        const widget = widgetResponse.message[0];
                        finalCss = widget.widget_style || '';
                        finalJs = widget.widget_javascript || '';
                    } else if (widgetResponse.message && typeof widgetResponse.message === 'object' && !Array.isArray(widgetResponse.message)) {
                        finalCss = widgetResponse.message.widget_style || '';
                        finalJs = widgetResponse.message.widget_javascript || '';
                    }
                }
            } catch (e) {
                logActivity(newFilePath, folderPath, `Error getting existing CSS/JS: ${e.message}`);
            }
        }
        
        // Ensure JavaScript is always a string (never undefined or null)
        finalJs = finalJs || '';
        
        logActivity(newFilePath, folderPath, `Final content before send (rename) - HTML: ${finalHtml.length} chars, CSS: ${finalCss.length} chars, JS: ${finalJs.length} chars`);
        
        // Update widget with new name
        const updateResponse = await updateWidget(apiKey, domain, {
            widget_id: widgetId,
            widget_name: newFileNameWithoutExt,
            widget_data: finalHtml,
            widget_style: finalCss,
            widget_javascript: finalJs
        });
        
        logAPI(newFilePath, folderPath, 'UPDATE_WIDGET_RENAME', '/api/v2/data_widgets/update', {
            widget_id: widgetId,
            widget_name: newFileNameWithoutExt
        }, updateResponse);
        
        if (updateResponse && (updateResponse.status === 'succes' || updateResponse.status === 'success')) {
            // Update widget ID mapping to new file path
            removeWidgetId(oldFilePath);
            saveWidgetId(newFilePath, widgetId);
            logActivity(newFilePath, folderPath, `Widget renamed successfully to: ${newFileNameWithoutExt}`);
            vscode.window.showInformationMessage(`Widget renamed to ${newFileNameWithoutExt}`);
        } else {
            logActivity(newFilePath, folderPath, `Failed to rename widget: ${updateResponse?.message || 'Unknown error'}`);
            vscode.window.showErrorMessage(`Failed to rename widget: ${newFileNameWithoutExt}`);
        }
    } catch (error) {
        logActivity(newFilePath, folderPath, `Error renaming widget: ${error.message}`);
        vscode.window.showErrorMessage(`Error renaming widget: ${error.message}`);
    }
}

// Handle file open - sync and load widget data
async function handleFileOpen(uri) {
    const filePath = uri.fsPath;
    
    // Skip log files
    if (path.basename(filePath) === 'extension-logs.html') {
        return;
    }
    
    // Only process PHP files
    if (path.extname(filePath).toLowerCase() !== '.php') {
        return;
    }
    
    // Check if extension is globally enabled
    if (!isExtensionGloballyEnabled()) {
        return;
    }
    
    const settings = getSettingsForFile(filePath);
    
    if (!settings.isFolderSpecific || !settings.folderPath) {
        return;
    }
    
    const enabled = settings.enabled;
    const apiKey = settings.apiKey;
    const domain = settings.domain;
    const folderPath = settings.folderPath;
    
    if (!enabled || !apiKey || !domain) {
        return;
    }
    
    // Small delay to ensure file is fully opened
    await new Promise(resolve => setTimeout(resolve, 500));
    
    const fileName = path.basename(filePath);
    const fileNameWithoutExt = path.basename(filePath, path.extname(filePath));
    
    // Check if widget exists
    let widgetId = getWidgetId(filePath);
    
    if (!widgetId) {
        widgetId = await getWidgetIdByName(apiKey, domain, fileNameWithoutExt, filePath, folderPath);
        if (widgetId) {
            saveWidgetId(filePath, widgetId);
        }
    }
    
    if (widgetId) {
        // Load widget data and sync with file
        logActivity(filePath, folderPath, `File opened: ${fileName} - Syncing with widget (ID: ${widgetId})`);
        
        // Show progress for file sync
        await vscode.window.withProgress({
            location: vscode.ProgressLocation.Notification,
            title: `Syncing file: ${fileNameWithoutExt}`,
            cancellable: false
        }, async (progress) => {
            try {
                progress.report({ increment: 0, message: 'Fetching widget data...' });
                
                const widgetResponse = await getWidget(apiKey, domain, widgetId);
                
                progress.report({ increment: 40, message: 'Processing widget data...' });
                
                if (widgetResponse && (widgetResponse.status === 'succes' || widgetResponse.status === 'success')) {
                    let widgetData = '';
                    let widgetStyle = '';
                    let widgetJavascript = '';
                    
                    // Extract from message array
                    if (widgetResponse.message && Array.isArray(widgetResponse.message) && widgetResponse.message.length > 0) {
                        const widget = widgetResponse.message[0];
                        widgetData = widget.widget_data || '';
                        widgetStyle = widget.widget_style || '';
                        widgetJavascript = widget.widget_javascript || '';
                    } else if (widgetResponse.message && typeof widgetResponse.message === 'object' && !Array.isArray(widgetResponse.message)) {
                        widgetData = widgetResponse.message.widget_data || '';
                        widgetStyle = widgetResponse.message.widget_style || '';
                        widgetJavascript = widgetResponse.message.widget_javascript || '';
                    }
                    
                    progress.report({ increment: 60, message: 'Combining sections...' });
                    
                    // Combine with separators
                    const combinedContent = combineFileContent(widgetData, widgetStyle, widgetJavascript);
                    
                    progress.report({ increment: 80, message: 'Checking file content...' });
                    
                    // Read current file content
                    let currentContent = '';
                    try {
                        currentContent = fs.readFileSync(filePath, 'utf8');
                    } catch (e) {
                        // File might be empty
                        currentContent = '';
                    }
                    
                    // Only update if content is different
                    if (currentContent !== combinedContent) {
                        progress.report({ increment: 90, message: 'Updating file...' });
                        fs.writeFileSync(filePath, combinedContent, 'utf8');
                        logActivity(filePath, folderPath, `File synced with widget data on open`);
                        progress.report({ increment: 100, message: 'Complete!' });
                        vscode.window.showInformationMessage(`File synced with widget: ${fileNameWithoutExt}`);
                    } else {
                        progress.report({ increment: 100, message: 'Already synced' });
                    }
                } else {
                    progress.report({ increment: 100, message: 'Failed' });
                }
            } catch (e) {
                progress.report({ increment: 100, message: 'Error occurred' });
                logActivity(filePath, folderPath, `Error syncing file on open: ${e.message}`);
            }
        });
    }
}

// Load all widgets from API and create files
async function loadAllWidgets(folderPath) {
    const folderSettings = getFolderSettings();
    const settings = folderSettings[folderPath];
    
    if (!settings || !settings.apiKey || !settings.domain || !settings.enabled) {
        vscode.window.showErrorMessage('Folder not configured or disabled');
        return;
    }
    
    const apiKey = settings.apiKey;
    const domain = settings.domain;
    
    // Show progress
    await vscode.window.withProgress({
        location: vscode.ProgressLocation.Notification,
        title: `Loading all widgets for: ${path.basename(folderPath)}`,
        cancellable: false
    }, async (progress) => {
        try {
            progress.report({ increment: 0, message: 'Fetching widgets list from API...' });
            
            // Get all widgets from API
            // Note: You may need to adjust this endpoint based on your API
            const endpoint = '/api/v2/data_widgets/list';
            const response = await makeAPIRequest(apiKey, domain, endpoint, 'GET', null);
            
            progress.report({ increment: 30, message: 'Processing widgets...' });
            
            if (response && (response.status === 'succes' || response.status === 'success')) {
                let widgets = [];
                
                // Extract widgets from response
                if (response.message && Array.isArray(response.message)) {
                    widgets = response.message;
                } else if (response.data && Array.isArray(response.data)) {
                    widgets = response.data;
                } else if (Array.isArray(response)) {
                    widgets = response;
                }
                
                if (widgets.length === 0) {
                    vscode.window.showInformationMessage('No widgets found');
                    return;
                }
                
                progress.report({ increment: 50, message: `Found ${widgets.length} widgets. Creating files...` });
                
                let created = 0;
                let updated = 0;
                let errors = 0;
                
                for (let i = 0; i < widgets.length; i++) {
                    const widget = widgets[i];
                    const widgetName = widget.widget_name || widget.name;
                    
                    if (!widgetName) continue;
                    
                    const filePath = path.join(folderPath, `${widgetName}.php`);
                    
                    progress.report({ 
                        increment: 50 + (i / widgets.length * 40), 
                        message: `Processing: ${widgetName} (${i + 1}/${widgets.length})` 
                    });
                    
                    try {
                        // Get full widget data
                        const widgetId = widget.widget_id || widget.id;
                        if (widgetId) {
                            const widgetResponse = await getWidget(apiKey, domain, widgetId);
                            
                            if (widgetResponse && (widgetResponse.status === 'succes' || widgetResponse.status === 'success')) {
                                let widgetData = '';
                                let widgetStyle = '';
                                let widgetJavascript = '';
                                
                                if (widgetResponse.message && Array.isArray(widgetResponse.message) && widgetResponse.message.length > 0) {
                                    const widgetObj = widgetResponse.message[0];
                                    widgetData = widgetObj.widget_data || '';
                                    widgetStyle = widgetObj.widget_style || '';
                                    widgetJavascript = widgetObj.widget_javascript || '';
                                }
                                
                                const combinedContent = combineFileContent(widgetData, widgetStyle, widgetJavascript);
                                
                                const fileExists = fs.existsSync(filePath);
                                fs.writeFileSync(filePath, combinedContent, 'utf8');
                                
                                if (fileExists) {
                                    updated++;
                                } else {
                                    created++;
                                }
                                
                                // Save widget ID mapping
                                saveWidgetId(filePath, widgetId);
                                
                                logActivity(filePath, folderPath, `Widget loaded: ${widgetName} (${fileExists ? 'updated' : 'created'})`);
                            }
                        } else {
                            // Use data from list if available
                            const widgetData = widget.widget_data || '';
                            const widgetStyle = widget.widget_style || '';
                            const widgetJavascript = widget.widget_javascript || '';
                            const combinedContent = combineFileContent(widgetData, widgetStyle, widgetJavascript);
                            
                            const fileExists = fs.existsSync(filePath);
                            fs.writeFileSync(filePath, combinedContent, 'utf8');
                            
                            if (fileExists) {
                                updated++;
                            } else {
                                created++;
                            }
                        }
                    } catch (e) {
                        errors++;
                        logActivity(filePath, folderPath, `Error loading widget ${widgetName}: ${e.message}`);
                    }
                }
                
                progress.report({ increment: 100, message: 'Complete!' });
                
                vscode.window.showInformationMessage(
                    `Loaded ${widgets.length} widgets: ${created} created, ${updated} updated${errors > 0 ? `, ${errors} errors` : ''}`
                );
            } else {
                vscode.window.showErrorMessage('Failed to fetch widgets from API');
            }
        } catch (error) {
            vscode.window.showErrorMessage(`Error loading widgets: ${error.message}`);
        }
    });
}

// Ensure get-widget-id widget exists, create if not
async function ensureGetWidgetIdExists(apiKey, domain, folderPath) {
    try {
        // Check if get-widget-id widget exists
        const widgetId = await getWidgetIdByName(apiKey, domain, 'get-widget-id', null, folderPath);
        
        if (widgetId) {
            // Widget exists, return
            return;
        }
        
        // Widget doesn't exist, create it
        logActivity(null, folderPath, `get-widget-id widget not found - Creating it now`);
        
        const getWidgetIdCode = getDefaultWidgetCode();
        
        const createResponse = await createWidget(apiKey, domain, {
            widget_name: 'get-widget-id',
            widget_data: getWidgetIdCode,
            widget_style: '',
            widget_javascript: ''
        });
        
        if (createResponse && (createResponse.status === 'succes' || createResponse.status === 'success')) {
            let newWidgetId = null;
            if (createResponse.data && createResponse.data.widget_id) {
                newWidgetId = createResponse.data.widget_id;
            } else if (createResponse.message && typeof createResponse.message === 'object' && createResponse.message.widget_id) {
                newWidgetId = createResponse.message.widget_id;
            } else if (createResponse.widget_id) {
                newWidgetId = createResponse.widget_id;
            }
            
            if (newWidgetId) {
                logActivity(null, folderPath, `get-widget-id widget created successfully (ID: ${newWidgetId})`);
            } else {
                logActivity(null, folderPath, `get-widget-id widget created but widget_id not found in response`);
            }
        } else {
            let errorMsg = 'Unknown error';
            if (createResponse?.message) {
                errorMsg = typeof createResponse.message === 'string' ? createResponse.message : JSON.stringify(createResponse.message);
            }
            logActivity(null, folderPath, `Failed to create get-widget-id widget: ${errorMsg}`);
        }
    } catch (error) {
        logActivity(null, folderPath, `Error ensuring get-widget-id widget exists: ${error.message}`);
    }
}

// Separator markers for splitting HTML, CSS, and JavaScript
const BD_SEPARATOR_HTML_START = '<!--  === BD WIDGET HTML START === -->';
const BD_SEPARATOR_HTML_END = '<!--  === BD WIDGET HTML END === -->';
const BD_SEPARATOR_CSS_START = '<!--  === BD WIDGET CSS START === -->';
const BD_SEPARATOR_CSS_END = '<!--  === BD WIDGET CSS END === -->';
const BD_SEPARATOR_JS_START = '<!--  === BD WIDGET JS START === -->';
const BD_SEPARATOR_JS_END = '<!--  === BD WIDGET JS END === -->';

// Parse file content and split into HTML, CSS, and JavaScript sections
function parseFileContent(fileContent) {
    const htmlStart = fileContent.indexOf(BD_SEPARATOR_HTML_START);
    const htmlEnd = fileContent.indexOf(BD_SEPARATOR_HTML_END);
    const cssStart = fileContent.indexOf(BD_SEPARATOR_CSS_START);
    const cssEnd = fileContent.indexOf(BD_SEPARATOR_CSS_END);
    const jsStart = fileContent.indexOf(BD_SEPARATOR_JS_START);
    const jsEnd = fileContent.indexOf(BD_SEPARATOR_JS_END);
    
    let html = '';
    let css = '';
    let js = '';
    
    // Check if separators exist
    const hasSeparators = (htmlStart !== -1 && htmlEnd !== -1) || 
                          (cssStart !== -1 && cssEnd !== -1) || 
                          (jsStart !== -1 && jsEnd !== -1);
    
    if (hasSeparators) {
        // Extract HTML section
        if (htmlStart !== -1 && htmlEnd !== -1 && htmlEnd > htmlStart) {
            html = fileContent.substring(htmlStart + BD_SEPARATOR_HTML_START.length, htmlEnd).trim();
        }
        
        // Extract CSS section
        if (cssStart !== -1 && cssEnd !== -1 && cssEnd > cssStart) {
            css = fileContent.substring(cssStart + BD_SEPARATOR_CSS_START.length, cssEnd).trim();
        }
        
        // Extract JavaScript section
        if (jsStart !== -1 && jsEnd !== -1 && jsEnd > jsStart) {
            js = fileContent.substring(jsStart + BD_SEPARATOR_JS_START.length, jsEnd).trim();
        }
    } else {
        // No separators found, put everything in HTML
        html = fileContent;
        css = '';
        js = '';
    }
    
    return { html, css, js, hasSeparators };
}

// Combine HTML, CSS, and JavaScript into file content with separators
function combineFileContent(html, css, js) {
    let content = '';
    
    if (html) {
        content += BD_SEPARATOR_HTML_START + '\n';
        content += html + '\n';
        content += BD_SEPARATOR_HTML_END + '\n\n';
    }
    
    if (css) {
        content += BD_SEPARATOR_CSS_START + '\n';
        content += css + '\n';
        content += BD_SEPARATOR_CSS_END + '\n\n';
    }
    
    if (js) {
        content += BD_SEPARATOR_JS_START + '\n';
        content += js + '\n';
        content += BD_SEPARATOR_JS_END + '\n';
    }
    
    // If all are empty, return default structure with separators
    if (!html && !css && !js) {
        content = BD_SEPARATOR_HTML_START + '\n';
        content += '// Your HTML/PHP code here\n';
        content += BD_SEPARATOR_HTML_END + '\n\n';
        content += BD_SEPARATOR_CSS_START + '\n';
        content += '/* Your CSS code here */\n';
        content += BD_SEPARATOR_CSS_END + '\n\n';
        content += BD_SEPARATOR_JS_START + '\n';
        content += '// Your JavaScript code here\n';
        content += BD_SEPARATOR_JS_END + '\n';
    }
    
    return content;
}

// Default PHP code for new widgets (this is the get-widget-id widget code)
function getDefaultWidgetCode() {
    return `<?php

header('Content-Type: application/json');

$db = brilliantDirectories::getDatabaseConfiguration('database');

// get widget from GET or POST
$widget = isset($_REQUEST['widget']) ? trim($_REQUEST['widget']) : '';

if($widget == '') {
    echo json_encode([
        'status' => 0,
        'message' => 'widget is required'
    ]);
    exit;
}

// simple BD query
$query = "
    SELECT widget_id 
    FROM data_widgets 
    WHERE widget_name = '".mysql_real_escape_string($widget)."' 
    LIMIT 1
";

$result = mysql($db, $query);
$widget_id = null;

if($row = mysql_fetch_assoc($result)) {
    $widget_id = $row['widget_id'];
}

if($widget_id) {
    echo json_encode([
        'status' => 1,
        'widget_id' => $widget_id
    ]);
} else {
    echo json_encode([
        'status' => 0,
        'message' => 'Widget not found'
    ]);
}

exit;

?>`;
}


// Helper function to make API requests
function makeAPIRequest(apiKey, domain, endpoint, method, formData) {
    return new Promise((resolve, reject) => {
        // Construct API URL
        let apiUrl = domain;
        if (!apiUrl.startsWith('http://') && !apiUrl.startsWith('https://')) {
            apiUrl = 'https://' + apiUrl;
        }
        
        // Ensure domain doesn't end with /
        apiUrl = apiUrl.replace(/\/$/, '');
        
        // Parse URL
        const url = new URL(apiUrl);
        const isHttps = url.protocol === 'https:';
        const client = isHttps ? https : http;
        
        // Build full path
        let requestPath = endpoint;
        if (!requestPath.startsWith('/')) {
            requestPath = '/' + requestPath;
        }
        
        // Encode form data
        let postData = '';
        if (formData && method !== 'GET') {
            const params = new URLSearchParams();
            for (const key in formData) {
                if (formData[key] !== undefined && formData[key] !== null) {
                    // Ensure widget_javascript is always included as a string
                    if (key === 'widget_javascript') {
                        const jsValue = formData[key] || '';
                        params.append(key, jsValue);
                        console.log(`[AutoSaveBD] Including widget_javascript: ${jsValue.length} chars`);
                    } else {
                        params.append(key, formData[key]);
                    }
                }
            }
            postData = params.toString();
            // Log if widget_javascript is in the request
            if (formData.widget_javascript !== undefined) {
                console.log(`[AutoSaveBD] widget_javascript in request: ${formData.widget_javascript ? formData.widget_javascript.length + ' chars' : 'empty'}`);
            } else {
                console.log(`[AutoSaveBD] WARNING: widget_javascript NOT in request data!`);
            }
        }

        const options = {
            hostname: url.hostname,
            port: url.port || (isHttps ? 443 : 80),
            path: requestPath,
            method: method,
            headers: {
                'X-Api-Key': apiKey,
                'User-Agent': 'VS Code Auto Save BD Extension'
            }
        };

        if (method !== 'GET' && formData) {
            options.headers['Content-Type'] = 'application/x-www-form-urlencoded';
            options.headers['Content-Length'] = Buffer.byteLength(postData);
        }

        const req = client.request(options, (res) => {
            let data = '';

            // Check for HTTP error status codes
            if (res.statusCode >= 400) {
                res.on('data', () => {}); // Drain response
                res.on('end', () => {
                    let errorMsg = `HTTP ${res.statusCode}`;
                    if (res.statusCode === 400) {
                        errorMsg = 'Bad Request - Invalid API request';
                    } else if (res.statusCode === 401) {
                        errorMsg = 'Unauthorized - Invalid API Key';
                    } else if (res.statusCode === 405) {
                        errorMsg = 'Method Not Allowed - Invalid request method';
                    } else if (res.statusCode === 429) {
                        errorMsg = 'Too Many Requests - Rate limit exceeded';
                    } else if (res.statusCode >= 500) {
                        errorMsg = `Server Error (${res.statusCode})`;
                    }
                    reject(new Error(errorMsg));
                });
                return;
            }

            res.on('data', (chunk) => {
                data += chunk;
            });

            res.on('end', () => {
                try {
                    if (data.trim() === '') {
                        resolve({ status: 'succes', message: 'Success' });
                        return;
                    }
                    const jsonData = JSON.parse(data);
                    
                    // Check if response indicates an error
                    if (jsonData.status === 'error' || (jsonData.status === 0 && jsonData.message && !jsonData.message.includes('not found'))) {
                        const errorMsg = jsonData.message || 'API returned error status';
                        reject(new Error(errorMsg));
                        return;
                    }
                    
                    resolve(jsonData);
                } catch (e) {
                    const errorMsg = `Invalid JSON response: ${data.substring(0, 100)}`;
                    reject(new Error(errorMsg));
                }
            });
        });

        req.on('error', (error) => {
            reject(error);
        });

        req.setTimeout(15000, () => {
            req.destroy();
            reject(new Error('Request timeout'));
        });

        if (method !== 'GET' && postData) {
            req.write(postData);
        }

        req.end();
    });
}

// Create widget
function createWidget(apiKey, domain, widgetData) {
    return makeAPIRequest(apiKey, domain, '/api/v2/data_widgets/create', 'POST', widgetData);
}

// Update widget
function updateWidget(apiKey, domain, widgetData) {
    return makeAPIRequest(apiKey, domain, '/api/v2/data_widgets/update', 'PUT', widgetData);
}

// Get widget (for reading)
function getWidget(apiKey, domain, widgetId) {
    return makeAPIRequest(apiKey, domain, `/api/v2/data_widgets/get/${widgetId}`, 'GET');
}

function deactivate() {
    if (settingsPanel) {
        settingsPanel.dispose();
    }
    if (fileWatcher) {
        fileWatcher.dispose();
    }
}

module.exports = {
    activate,
    deactivate
};