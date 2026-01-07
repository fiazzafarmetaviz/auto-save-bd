# Auto Save BD Extension

A VS Code extension that automatically syncs files with BD Widgets API. When you create, update, or delete files, the corresponding widgets are automatically created, updated, or deleted in your database.

## Features

- **Settings Management**: Easy-to-use interface for managing API key and domain settings
- **Auto Widget Sync**: Automatically syncs files with BD Widgets
  - **Create Widget**: When a new file is created, a widget is automatically created
  - **Update Widget**: When a file is saved/changed, the corresponding widget is updated
  - **Delete Widget**: When a file is deleted, the corresponding widget is deleted
- **Enable/Disable**: Toggle the extension on or off as needed
- **View & Update**: See current settings and update them anytime
- **Remove Settings**: Clear all settings when needed

## Installation

1. Open VS Code
2. Press `F1` or `Ctrl+Shift+P` to open the command palette
3. Type "Extensions: Install from VSIX" (if you have a .vsix file)
4. Or copy this extension folder to your VS Code extensions directory:
   - Windows: `%USERPROFILE%\.vscode\extensions\`
   - macOS: `~/.vscode/extensions/`
   - Linux: `~/.vscode/extensions/`

## Usage

### Setting Up

1. Press `F1` or `Ctrl+Shift+P` to open the command palette
2. Type "Open API Settings" and select it
3. Enter your API Key and Domain
4. Click "Save Settings"
5. Toggle the switch to enable/disable the extension

### How It Works

The extension automatically syncs your files with BD Widgets:

1. **File Created** → Widget Created
   - When you create a new file, the extension reads the file content
   - Creates a widget via `POST /api/v2/data_widgets/create`
   - Stores the widget_id mapping for future updates

2. **File Saved/Changed** → Widget Updated
   - When you save or modify a file, the extension detects the change
   - Updates the corresponding widget via `PUT /api/v2/data_widgets/update`
   - Uses the stored widget_id to update the correct widget

3. **File Deleted** → Widget Deleted
   - When you delete a file, the extension detects the deletion
   - Deletes the corresponding widget via `POST /api/v2/data_widgets/delete`
   - Removes the widget_id mapping

### API Endpoints Used

The extension uses the following BD Widgets API endpoints:

- **POST** `/api/v2/data_widgets/create` - Create widget when file is created
- **PUT** `/api/v2/data_widgets/update` - Update widget when file is changed
- **POST** `/api/v2/data_widgets/delete` - Delete widget when file is deleted
- **GET** `/api/v2/data_widgets/get/{widget_id}` - Read widget (available but not auto-used)

### API Authentication

All API requests use the `X-Api-Key` header for authentication. The API key and domain are stored securely in VS Code's configuration.

### Configuration

The extension stores settings in VS Code's global configuration:
- **API Key**: Your API authentication key (used in `X-Api-Key` header)
- **Domain**: Your API domain/base URL (e.g., `https://example.com` or `example.com`)
  - The extension automatically appends `/api/v2/data_widgets/...` to your domain
- **Enabled**: Toggle to enable/disable widget sync functionality

**Note**: The domain should be your base domain (without `/api`). The extension automatically constructs the full API path.

## Commands

- `Open API Settings`: Opens the settings panel to manage your API key and domain

## Requirements

- VS Code version 1.74.0 or higher

## Extension Settings

This extension contributes the following settings:

- `autoSaveBd.apiKey`: API Key for Auto Save BD
- `autoSaveBd.domain`: Domain for Auto Save BD
- `autoSaveBd.enabled`: Enable or disable Auto Save BD

## Widget Code Separators

The extension supports splitting your widget code into three sections: **HTML**, **CSS**, and **JavaScript**. This allows you to organize your code and have it properly stored in the widget's `widget_data`, `widget_style`, and `widget_javascript` fields.

### Using Separators

To split your code into sections, use the following separator comments in your PHP file:

```php
// === BD WIDGET HTML START ===
<?php
// Your HTML/PHP code here
?>
// === BD WIDGET HTML END ===

// === BD WIDGET CSS START ===
<style>
/* Your CSS code here */
</style>
// === BD WIDGET CSS END ===

// === BD WIDGET JS START ===
<script>
// Your JavaScript code here
</script>
// === BD WIDGET JS END ===
```

### How It Works

1. **With Separators**: If your file contains the separator comments, the extension will:
   - Extract the HTML/PHP code between `BD WIDGET HTML START` and `BD WIDGET HTML END`
   - Extract the CSS code between `BD WIDGET CSS START` and `BD WIDGET CSS END`
   - Extract the JavaScript code between `BD WIDGET JS START` and `BD WIDGET JS END`
   - Update the widget's `widget_data`, `widget_style`, and `widget_javascript` fields accordingly

2. **Without Separators**: If your file doesn't contain separators:
   - All content is stored in the `widget_data` field (HTML section)
   - The `widget_style` and `widget_javascript` fields are preserved from the existing widget (if it exists)
   - If creating a new widget, CSS and JavaScript fields will be empty

3. **New File Creation**: When creating a new file:
   - If a widget already exists, the extension loads its data and creates the file with proper separators
   - If no widget exists, the new file is created with separator structure as a template

### Example

```php
// === BD WIDGET HTML START ===
<?php
$db = brilliantDirectories::getDatabaseConfiguration('database');
$query = "SELECT * FROM users";
$result = mysql($db, $query);
?>
<div class="user-list">
    <?php while($row = mysql_fetch_assoc($result)): ?>
        <div class="user-item"><?php echo $row['name']; ?></div>
    <?php endwhile; ?>
</div>
// === BD WIDGET HTML END ===

// === BD WIDGET CSS START ===
<style>
.user-list {
    padding: 20px;
}
.user-item {
    margin: 10px 0;
    padding: 10px;
    background: #f0f0f0;
}
</style>
// === BD WIDGET CSS END ===

// === BD WIDGET JS START ===
<script>
document.addEventListener('DOMContentLoaded', function() {
    console.log('User list loaded');
});
</script>
// === BD WIDGET JS END ===
```

## Notes

- The extension tracks widget_id mappings in workspace state
- Each file is automatically synced with its corresponding widget
- The extension respects the enable/disable toggle
- API calls use `X-Api-Key` header for authentication
- Widget data is stored with file content in `widget_data` field
- Widget CSS is stored in `widget_style` field
- Widget JavaScript is stored in `widget_javascript` field
- File name is stored in `widget_name` field
- All widget operations use `application/x-www-form-urlencoded` format
- Separator comments are PHP-style comments (`//`) that won't interfere with your code

## License

MIT

