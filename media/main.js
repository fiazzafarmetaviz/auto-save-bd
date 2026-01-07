(function() {
    const vscode = acquireVsCodeApi();

    // DOM elements
    const addFolderBtn = document.getElementById('addFolderBtn');
    const foldersList = document.getElementById('foldersList');
    const globalToggle = document.getElementById('globalToggle');
    const globalStatus = document.getElementById('globalStatus');
    const addFolderForm = document.getElementById('addFolderForm');
    const editFolderForm = document.getElementById('editFolderForm');
    const messageBox = document.getElementById('messageBox');

    // Form elements
    const addFolderPath = document.getElementById('addFolderPath');
    const addApiKey = document.getElementById('addApiKey');
    const addDomain = document.getElementById('addDomain');
    const addEnabled = document.getElementById('addEnabled');
    const saveFolderBtn = document.getElementById('saveFolderBtn');
    const cancelAddBtn = document.getElementById('cancelAddBtn');
    const toggleAddApiKey = document.getElementById('toggleAddApiKey');

    const editFolderPath = document.getElementById('editFolderPath');
    const editApiKey = document.getElementById('editApiKey');
    const editDomain = document.getElementById('editDomain');
    const editEnabled = document.getElementById('editEnabled');
    const updateFolderBtn = document.getElementById('updateFolderBtn');
    const cancelEditBtn = document.getElementById('cancelEditBtn');
    const toggleEditApiKey = document.getElementById('toggleEditApiKey');

    // Notify extension that webview is ready
    vscode.postMessage({ command: 'ready' });

    // Listen for messages from extension
    window.addEventListener('message', event => {
        const message = event.data;

        switch (message.command) {
            case 'loadFolders':
                loadFoldersIntoUI(message.folders, message.globalEnabled);
                break;
            case 'showAddFolderForm':
                showAddFolderForm(message.folderPath, message.folderName);
                break;
            case 'showEditFolderForm':
                showEditFolderForm(message.folderPath, message.folderName, message.apiKey, message.domain, message.enabled);
                break;
            case 'showSuccess':
                showMessage(message.message, 'success');
                break;
            case 'showError':
                showMessage(message.message, 'error');
                break;
        }
    });

    // Add folder button
    addFolderBtn.addEventListener('click', () => {
        vscode.postMessage({ command: 'addFolder' });
    });

    // Clear all data button
    const clearAllDataBtn = document.getElementById('clearAllDataBtn');
    clearAllDataBtn.addEventListener('click', () => {
        vscode.postMessage({ command: 'clearAllData' });
    });

    // Global toggle
    globalToggle.addEventListener('change', () => {
        const enabled = globalToggle.checked;
        vscode.postMessage({
            command: 'toggleGlobal',
            enabled: enabled
        });
    });

    // Save folder button
    saveFolderBtn.addEventListener('click', () => {
        const folderPath = addFolderPath.value;
        const apiKey = addApiKey.value.trim();
        const domain = addDomain.value.trim();
        const enabled = addEnabled.checked;

        if (!apiKey || !domain) {
            showMessage('Please enter both API Key and Domain', 'error');
            return;
        }

        vscode.postMessage({
            command: 'saveFolder',
            folderPath: folderPath,
            apiKey: apiKey,
            domain: domain,
            enabled: enabled
        });

        // Hide form and clear inputs
        addFolderForm.style.display = 'none';
        addApiKey.value = '';
        addDomain.value = '';
        addEnabled.checked = true;
    });

    // Cancel add button
    cancelAddBtn.addEventListener('click', () => {
        addFolderForm.style.display = 'none';
        addApiKey.value = '';
        addDomain.value = '';
        addEnabled.checked = true;
    });

    // Update folder button
    updateFolderBtn.addEventListener('click', () => {
        const folderPath = editFolderPath.value;
        const apiKey = editApiKey.value.trim();
        const domain = editDomain.value.trim();
        const enabled = editEnabled.checked;

        if (!apiKey || !domain) {
            showMessage('Please enter both API Key and Domain', 'error');
            return;
        }

        vscode.postMessage({
            command: 'updateFolder',
            folderPath: folderPath,
            apiKey: apiKey,
            domain: domain,
            enabled: enabled
        });

        // Hide form
        editFolderForm.style.display = 'none';
    });

    // Cancel edit button
    cancelEditBtn.addEventListener('click', () => {
        editFolderForm.style.display = 'none';
    });

    // Toggle password visibility
    toggleAddApiKey.addEventListener('click', () => {
        if (addApiKey.type === 'password') {
            addApiKey.type = 'text';
            toggleAddApiKey.textContent = '🙈';
        } else {
            addApiKey.type = 'password';
            toggleAddApiKey.textContent = '👁️';
        }
    });

    toggleEditApiKey.addEventListener('click', () => {
        if (editApiKey.type === 'password') {
            editApiKey.type = 'text';
            toggleEditApiKey.textContent = '🙈';
        } else {
            editApiKey.type = 'password';
            toggleEditApiKey.textContent = '👁️';
        }
    });

    function showAddFolderForm(folderPath, folderName) {
        addFolderPath.value = folderPath;
        addApiKey.value = '';
        addDomain.value = '';
        addEnabled.checked = true;
        addFolderForm.style.display = 'block';
        editFolderForm.style.display = 'none';
        addFolderForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function showEditFolderForm(folderPath, folderName, apiKey, domain, enabled) {
        editFolderPath.value = folderPath;
        editApiKey.value = apiKey;
        editDomain.value = domain;
        editEnabled.checked = enabled;
        editFolderForm.style.display = 'block';
        addFolderForm.style.display = 'none';
        editFolderForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }

    function showMessage(message, type) {
        messageBox.textContent = message;
        messageBox.className = type === 'success' ? 'message-success' : 'message-error';
        messageBox.style.display = 'block';
        
        setTimeout(() => {
            messageBox.style.display = 'none';
        }, 3000);
    }

    function loadFoldersIntoUI(folders, globalEnabled) {
        // Update global toggle
        globalToggle.checked = globalEnabled !== false;
        globalStatus.textContent = globalEnabled !== false ? 'Enabled' : 'Disabled';
        globalStatus.className = globalEnabled !== false ? 'status-enabled' : 'status-disabled';

        if (!folders || folders.length === 0) {
            foldersList.innerHTML = '<p style="color: #888; padding: 10px;">No folders configured. Click "Add Folder" to get started.</p>';
            return;
        }

        let html = '';
        folders.forEach(folder => {
            html += `
                <div class="folder-item">
                    <div class="folder-info">
                        <div class="folder-header">
                            <strong>${folder.name}</strong>
                            <label class="switch switch-small">
                                <input type="checkbox" class="folder-toggle" data-folder-path="${folder.path}" ${folder.enabled !== false ? 'checked' : ''}>
                                <span class="slider slider-small"></span>
                            </label>
                        </div>
                        <span class="folder-path">${folder.path}</span>
                        <div class="folder-settings">
                            <span><strong>Domain:</strong> ${folder.domain || 'Not set'}</span>
                            <span><strong>API Key:</strong> ${folder.apiKey ? '••••••••' : 'Not set'}</span>
                            <span><strong>Status:</strong> ${folder.enabled !== false ? 'Enabled' : 'Disabled'}</span>
                        </div>
                    </div>
                    <div class="folder-actions">
                        <button class="btn btn-primary btn-small" data-folder-path="${folder.path}" data-action="load-widgets">📥 Load All Widgets</button>
                        <button class="btn btn-secondary btn-small" data-folder-path="${folder.path}" data-action="edit">Edit</button>
                        <button class="btn btn-outline btn-small" data-folder-path="${folder.path}" data-action="view-logs">Logs</button>
                        <button class="btn btn-danger btn-small" data-folder-path="${folder.path}" data-action="remove">Remove</button>
                    </div>
                </div>
            `;
        });
        foldersList.innerHTML = html;

        // Add event listeners to buttons
        foldersList.querySelectorAll('button').forEach(btn => {
            btn.addEventListener('click', () => {
                const folderPath = btn.getAttribute('data-folder-path');
                const action = btn.getAttribute('data-action');
                
                if (action === 'remove') {
                    if (confirm(`Remove settings for folder: ${path.basename(folderPath)}?`)) {
                        vscode.postMessage({
                            command: 'removeFolder',
                            folderPath: folderPath
                        });
                    }
                } else if (action === 'view-logs') {
                    vscode.postMessage({
                        command: 'viewLogs',
                        folderPath: folderPath
                    });
                } else if (action === 'edit') {
                    vscode.postMessage({
                        command: 'editFolder',
                        folderPath: folderPath
                    });
                } else if (action === 'load-widgets') {
                    if (confirm(`Load all widgets from API for folder: ${folderPath}? This will create/update PHP files for all widgets.`)) {
                        vscode.postMessage({
                            command: 'loadAllWidgets',
                            folderPath: folderPath
                        });
                    }
                }
            });
        });

        // Add event listeners to folder toggles
        foldersList.querySelectorAll('.folder-toggle').forEach(toggle => {
            toggle.addEventListener('change', () => {
                const folderPath = toggle.getAttribute('data-folder-path');
                const enabled = toggle.checked;
                vscode.postMessage({
                    command: 'toggleFolder',
                    folderPath: folderPath,
                    enabled: enabled
                });
            });
        });
    }
})();
