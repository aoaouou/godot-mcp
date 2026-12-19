extends RefCounted

const API_ROOT := "https://godotengine.org/asset-library/api"
const TEXT_EXTENSIONS := [
    "gd", "tscn", "tres", "godot", "cfg", "import", "md", "txt", "json",
    "yml", "yaml", "ini", "uid", "shader", "gdshader", "csv", "xml",
    "html", "htm", "css", "js", "py", "glsl", "frag", "vert", "hlsl",
    "toml", "license", "bash", "bat", "cmd", "ps1",
]

func _cleanup_http(http: HTTPRequest) -> void:
    if http == null:
        return
    if is_instance_valid(http) and http.get_parent() != null:
        http.get_parent().remove_child(http)
    if is_instance_valid(http):
        http.queue_free()

func _is_text_file(file_path: String) -> bool:
    var name := file_path.get_file().to_lower()
    if name in ["license", "readme", "credits", "changelog", "authors", "copying", "notice"]:
        return true
    var ext := file_path.get_extension().to_lower()
    return ext in TEXT_EXTENSIONS

func _is_valid_utf8(buffer: PackedByteArray) -> bool:
    var text := buffer.get_string_from_utf8()
    return text.to_utf8_buffer() == buffer

func _request_bytes(url: String, download_file: String = "") -> Dictionary:
    var http := HTTPRequest.new()
    http.follow_redirects = true
    http.timeout = 180
    if download_file != "":
        http.download_file = download_file
    Engine.get_main_loop().root.add_child(http)
    var request_err := http.request(url)
    if request_err != OK:
        _cleanup_http(http)
        return { "ok": false, "error": "request failed: %d" % request_err }
    var response = await http.request_completed
    var result: int = response[0]
    var response_code: int = response[1]
    var body: PackedByteArray = response[3]
    _cleanup_http(http)
    if result != HTTPRequest.RESULT_SUCCESS or response_code < 200 or response_code >= 300:
        return { "ok": false, "error": "HTTP result=%d code=%d" % [result, response_code] }
    return { "ok": true, "body": body, "code": response_code }

func _request_json(url: String) -> Dictionary:
    var response = await _request_bytes(url)
    if not response.get("ok", false):
        return response
    var text: String = (response.get("body") as PackedByteArray).get_string_from_utf8()
    var parsed = JSON.parse_string(text)
    if parsed == null:
        return { "ok": false, "error": "invalid JSON response" }
    return { "ok": true, "data": parsed }

func _matches_query(asset: Dictionary, query: String) -> bool:
    if query == "":
        return true
    var q := query.to_lower()
    for key in ["title", "author", "description", "category", "version_string"]:
        if String(asset.get(key, "")).to_lower().contains(q):
            return true
    return false

func _summarize(asset: Dictionary) -> Dictionary:
    return {
        "asset_id": str(asset.get("asset_id", "")),
        "title": str(asset.get("title", "")),
        "author": str(asset.get("author", "")),
        "category": str(asset.get("category", "")),
        "godot_version": str(asset.get("godot_version", "")),
        "cost": str(asset.get("cost", "")),
        "version_string": str(asset.get("version_string", "")),
        "modify_date": str(asset.get("modify_date", "")),
        "icon_url": str(asset.get("icon_url", "")),
    }

func search_asset(params: Dictionary) -> Dictionary:
    var query := str(params.get("query", ""))
    var type_filter := str(params.get("type", ""))
    var category = params.get("category", null)
    var page = int(params.get("page", 0))
    var page_length = int(params.get("page_length", 40))
    var query_parts := PackedStringArray()
    if query != "":
        query_parts.append("filter=" + query.uri_encode())
    if type_filter != "":
        query_parts.append("type=" + type_filter.uri_encode())
    if category != null and str(category) != "":
        query_parts.append("category=" + str(category).uri_encode())
    query_parts.append("page=%d" % page)
    query_parts.append("page_length=%d" % page_length)
    var url := API_ROOT + "/asset?" + "&".join(query_parts)
    var response = await _request_json(url)
    if not response.get("ok", false):
        return { "error": { "code": -32000, "message": str(response.get("error", "request failed")) } }
    var data: Dictionary = response.get("data", {})
    var results: Array = data.get("result", [])
    var output: Array = []
    for item in results:
        if item is Dictionary:
            output.append(_summarize(item))

    # Godot Asset Library API filter is tag-oriented and misses many titles.
    # Fall back to a bounded client-side scan so normal keyword search works.
    if query != "" and output.is_empty() and page == 0:
        var first = await _request_json(API_ROOT + "/asset?page=0&page_length=200")
        if first.get("ok", false):
            var all_data: Dictionary = first.get("data", {})
            var pages := mini(int(all_data.get("pages", 1)), 10)
            for p in range(pages):
                var page_data = all_data if p == 0 else await _request_json(API_ROOT + "/asset?page=%d&page_length=200" % p)
                if not page_data.get("ok", false):
                    continue
                for item in page_data.get("data", {}).get("result", []):
                    if item is Dictionary and _matches_query(item, query):
                        output.append(_summarize(item))
                if output.size() >= page_length:
                    break

    return { "result": {
        "url": url,
        "total_items": data.get("total_items", output.size()),
        "page": data.get("page", page),
        "pages": data.get("pages", 1),
        "results": output,
    } }

func get_asset(params: Dictionary) -> Dictionary:
    var asset_id := str(params.get("asset_id", ""))
    if asset_id == "":
        return { "error": { "code": -32602, "message": "asset_id is required" } }
    var response = await _request_json(API_ROOT + "/asset/" + asset_id.uri_encode())
    if not response.get("ok", false):
        return { "error": { "code": -32000, "message": str(response.get("error", "request failed")) } }
    return { "result": response.get("data", {}) }

func install_asset(params: Dictionary) -> Dictionary:
    var asset_id := str(params.get("asset_id", ""))
    if asset_id == "":
        return { "error": { "code": -32602, "message": "asset_id is required" } }
    var detail_response = await _request_json(API_ROOT + "/asset/" + asset_id.uri_encode())
    if not detail_response.get("ok", false):
        return { "error": { "code": -32000, "message": str(detail_response.get("error", "request failed")) } }
    var detail: Dictionary = detail_response.get("data", {})
    var download_url := str(detail.get("download_url", ""))
    if download_url == "":
        return { "error": { "code": -32000, "message": "asset has no download_url" } }

    var base_dir := "user://godot_mcp_assetlib/" + asset_id
    var abs_base := ProjectSettings.globalize_path(base_dir)
    DirAccess.make_dir_recursive_absolute(abs_base)
    var zip_path := base_dir + "/asset.zip"
    var response = await _request_bytes(download_url, zip_path)
    if not response.get("ok", false):
        return { "error": { "code": -32000, "message": str(response.get("error", "download failed")) } }
    return _extract_zip(asset_id, zip_path, str(detail.get("title", "")), "Godot AssetLib default download")

func _extract_zip(asset_id: String, zip_path: String, title: String, source: String) -> Dictionary:
    var zip := ZIPReader.new()
    var open_err := zip.open(zip_path)
    if open_err != OK:
        return { "error": { "code": -32000, "message": "ZIPReader.open failed: %d" % open_err } }

    var entries: Array[String] = []
    for rel in zip.get_files():
        var file_path := str(rel)
        if not file_path.ends_with("/"):
            entries.append(file_path)

    var has_addons := false
    for file_path in entries:
        if file_path.find("/addons/") >= 0 or file_path.begins_with("addons/"):
            has_addons = true
            break

    var root_prefix := ""
    if entries.size() > 0 and not has_addons:
        var first_slash := entries[0].find("/")
        if first_slash >= 0:
            var candidate := entries[0].substr(0, first_slash) + "/"
            var all_share := true
            for file_path in entries:
                if not file_path.begins_with(candidate):
                    all_share = false
                    break
            if all_share:
                root_prefix = candidate

    var installed: Array[String] = []
    var skipped_invalid_utf8: Array[String] = []
    for file_path in entries:
        var target_rel := file_path
        if has_addons:
            var addon_marker := file_path.find("/addons/")
            if addon_marker >= 0:
                target_rel = file_path.substr(addon_marker + 1)
            elif file_path.begins_with("addons/"):
                pass
            else:
                continue
            if not target_rel.begins_with("addons/"):
                continue
        else:
            if root_prefix != "" and target_rel.begins_with(root_prefix):
                target_rel = target_rel.substr(root_prefix.length())
            if target_rel == "" or target_rel == "project.godot" or target_rel == "engine.cfg":
                continue
        if target_rel.contains(".."):
            continue
        var target := "res://" + target_rel
        DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path(target.get_base_dir()))
        var file := FileAccess.open(target, FileAccess.WRITE)
        if file == null:
            continue
        var buffer := zip.read_file(file_path)
        if _is_text_file(target_rel) and not _is_valid_utf8(buffer):
            skipped_invalid_utf8.append(target_rel)
            file.close()
            continue
        file.store_buffer(buffer)
        file.close()
        installed.append(target_rel)

    zip.close()
    if Engine.is_editor_hint():
        EditorInterface.get_resource_filesystem().scan()
    return { "result": {
        "asset_id": asset_id,
        "title": title,
        "installed_files": installed,
        "count": installed.size(),
        "skipped_invalid_utf8": skipped_invalid_utf8,
        "source": source,
        "mode": "addons" if has_addons else "project_root",
    } }

func install_local_asset(params: Dictionary) -> Dictionary:
    var asset_id := str(params.get("asset_id", ""))
    var zip_path := str(params.get("zip_path", ""))
    if asset_id == "" or zip_path == "":
        return { "error": { "code": -32602, "message": "asset_id and zip_path are required" } }
    return _extract_zip(asset_id, zip_path, str(params.get("title", "")), "Godot ZIPReader install")
