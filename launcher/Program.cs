using System.Diagnostics;
using System.Net.Http;
using System.Text;
using System.Windows.Forms;

namespace TamperLauncher;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new LauncherForm());
    }
}

internal sealed class LauncherForm : Form
{
    private const int Port = 3000;
    private const string AppUrl = "http://127.0.0.1:3000/";
    private const string HealthUrl = "http://127.0.0.1:3000/api/v1/health";

    private readonly HttpClient httpClient = new()
    {
        Timeout = TimeSpan.FromSeconds(2)
    };

    private readonly Label titleLabel = new()
    {
        AutoSize = true,
        Font = new Font("Microsoft YaHei UI", 16, FontStyle.Bold),
        Location = new Point(18, 18),
        Text = "AI 篡改检测工作台"
    };

    private readonly Label statusLabel = new()
    {
        AutoSize = false,
        Font = new Font("Microsoft YaHei UI", 10),
        Location = new Point(20, 60),
        Size = new Size(560, 28),
        Text = "准备启动服务..."
    };

    private readonly TextBox logBox = new()
    {
        Location = new Point(20, 102),
        Size = new Size(640, 268),
        Multiline = true,
        ReadOnly = true,
        ScrollBars = ScrollBars.Vertical,
        Font = new Font("Consolas", 9),
        BackColor = Color.FromArgb(248, 250, 252)
    };

    private readonly Button openButton = new()
    {
        Location = new Point(20, 392),
        Size = new Size(142, 38),
        Text = "打开页面",
        Enabled = false
    };

    private readonly Button restartButton = new()
    {
        Location = new Point(176, 392),
        Size = new Size(142, 38),
        Text = "重新启动服务",
        Enabled = false
    };

    private readonly Button installPythonButton = new()
    {
        Location = new Point(332, 392),
        Size = new Size(170, 38),
        Text = "安装 Python 依赖",
        Enabled = false
    };

    private readonly Button stopButton = new()
    {
        Location = new Point(518, 392),
        Size = new Size(142, 38),
        Text = "停止服务",
        Enabled = false
    };

    private Process? serverProcess;
    private string projectRoot = "";
    private string bundledPython = "";
    private string venvPython = "";
    private bool ownsServerProcess;
    private bool isBusy;

    public LauncherForm()
    {
        Text = "AI 篡改检测工作台启动器";
        ClientSize = new Size(684, 454);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Microsoft YaHei UI", 9);

        Controls.Add(titleLabel);
        Controls.Add(statusLabel);
        Controls.Add(logBox);
        Controls.Add(openButton);
        Controls.Add(restartButton);
        Controls.Add(installPythonButton);
        Controls.Add(stopButton);

        Shown += async (_, _) => await StartOrAttachAsync();
        FormClosing += OnFormClosing;
        openButton.Click += (_, _) => OpenBrowser();
        restartButton.Click += async (_, _) => await RestartAsync();
        installPythonButton.Click += async (_, _) => await InstallPythonDependenciesAsync();
        stopButton.Click += (_, _) => StopOwnedServer();
    }

    private async Task StartOrAttachAsync()
    {
        if (isBusy)
        {
            return;
        }

        isBusy = true;
        ToggleButtons(serviceReady: false);

        try
        {
            projectRoot = FindProjectRoot();
            if (string.IsNullOrWhiteSpace(projectRoot))
            {
                SetStatus("未找到项目目录。");
                AppendLog("没有找到 src\\server.js 和 package.json，请把启动器放在项目目录内或其子目录内。");
                return;
            }

            AppendLog($"项目目录: {projectRoot}");
            bundledPython = GetBundledPythonPath();
            venvPython = GetVenvPythonPath();
            AppendLog($"内置 Python: {bundledPython}");
            AppendLog($"项目 Python: {venvPython}");

            if (await IsServiceHealthyAsync())
            {
                ownsServerProcess = false;
                SetStatus("服务已经在运行，正在打开页面。");
                AppendLog($"检测到 {AppUrl} 已可访问，将直接使用当前服务。");
                ToggleButtons(serviceReady: true);
                OpenBrowser();
                _ = CheckPythonDependenciesAsync();
                return;
            }

            if (!await EnsureNodeDependenciesAsync())
            {
                return;
            }

            await StartServerAsync();
        }
        catch (Exception ex)
        {
            SetStatus("启动失败。");
            AppendLog(ex.Message);
        }
        finally
        {
            isBusy = false;
            restartButton.Enabled = true;
        }
    }

    private async Task RestartAsync()
    {
        StopOwnedServer();
        await Task.Delay(600);
        await StartOrAttachAsync();
    }

    private async Task<bool> EnsureNodeDependenciesAsync()
    {
        var nodePath = await FindCommandAsync("node");
        if (string.IsNullOrWhiteSpace(nodePath))
        {
            SetStatus("未找到 Node.js。");
            AppendLog("请先安装 Node.js，然后重新打开本启动器。");
            return false;
        }

        AppendLog($"Node.js: {nodePath}");

        var nodeModules = Path.Combine(projectRoot, "node_modules");
        if (Directory.Exists(nodeModules))
        {
            return true;
        }

        var npmPath = await FindCommandAsync("npm.cmd") ?? await FindCommandAsync("npm");
        if (string.IsNullOrWhiteSpace(npmPath))
        {
            SetStatus("未找到 npm。");
            AppendLog("项目缺少 node_modules，但没有找到 npm，无法自动安装 Node 依赖。");
            return false;
        }

        SetStatus("首次启动，正在安装 Node 依赖...");
        AppendLog("开始执行 npm install。");
        var result = await RunProcessAsync("cmd.exe", "/d /s /c \"npm install\"", projectRoot, TimeSpan.FromMinutes(8));
        if (result.ExitCode != 0)
        {
            SetStatus("Node 依赖安装失败。");
            AppendLog(result.AllOutput);
            return false;
        }

        AppendLog("Node 依赖安装完成。");
        return true;
    }

    private async Task StartServerAsync()
    {
        var nodePath = await FindCommandAsync("node");
        if (string.IsNullOrWhiteSpace(nodePath))
        {
            SetStatus("未找到 Node.js。");
            AppendLog("请先安装 Node.js。");
            return;
        }

        SetStatus("正在启动后端服务...");
        AppendLog("启动 node src/server.js");

        var startInfo = new ProcessStartInfo
        {
            FileName = nodePath,
            Arguments = "src/server.js",
            WorkingDirectory = projectRoot,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8
        };
        startInfo.Environment["PYTHON_BIN"] = ResolvePreferredPythonForServer();
        startInfo.Environment["HF_CACHE_DIR"] = Path.Combine(projectRoot, ".hf_cache");
        startInfo.Environment["HF_HUB_DISABLE_SYMLINKS_WARNING"] = "1";
        startInfo.Environment["DETECTOR_TIMEOUT_MS"] = "300000";

        serverProcess = new Process
        {
            StartInfo = startInfo,
            EnableRaisingEvents = true
        };
        serverProcess.OutputDataReceived += (_, e) => AppendLog(e.Data);
        serverProcess.ErrorDataReceived += (_, e) => AppendLog(e.Data);
        serverProcess.Exited += (_, _) =>
        {
            if (ownsServerProcess)
            {
                SetStatus("后端服务已停止。");
                ToggleButtons(serviceReady: false);
            }
        };

        serverProcess.Start();
        serverProcess.BeginOutputReadLine();
        serverProcess.BeginErrorReadLine();
        ownsServerProcess = true;
        stopButton.Enabled = true;

        for (var i = 0; i < 40; i++)
        {
            if (serverProcess.HasExited)
            {
                SetStatus("后端服务启动失败。");
                AppendLog($"Node 进程已退出，退出码: {serverProcess.ExitCode}");
                return;
            }

            if (await IsServiceHealthyAsync())
            {
                SetStatus($"服务已启动: {AppUrl}");
                AppendLog("健康检查通过，正在打开浏览器。");
                ToggleButtons(serviceReady: true);
                OpenBrowser();
                _ = CheckPythonDependenciesAsync();
                return;
            }

            await Task.Delay(500);
        }

        SetStatus("服务启动超时。");
        AppendLog($"请检查 {Port} 端口是否被占用，或查看上方日志。");
    }

    private async Task CheckPythonDependenciesAsync()
    {
        installPythonButton.Enabled = true;

        var requirements = Path.Combine(projectRoot, "requirements.txt");
        if (!File.Exists(requirements))
        {
            AppendLog("未找到 requirements.txt，跳过 Python 依赖检查。");
            return;
        }

        AppendLog("正在检查 Python 检测依赖...");
        var pythonForCheck = ResolvePreferredPythonForServer();
        if (pythonForCheck == "python")
        {
            AppendLog("项目内 .venv 或 runtime\\python 尚未创建。若需要检测功能，请点击“安装 Python 依赖”。");
            return;
        }

        var code = "import cv2, numpy, PIL, torch, torchvision, transformers, librosa, soundfile";
        var result = await RunProcessAsync(pythonForCheck, $"-c \"{code}\"", projectRoot, TimeSpan.FromSeconds(45), logOutput: false);
        if (result.ExitCode == 0)
        {
            AppendLog("Python 检测依赖已就绪。");
            return;
        }

        AppendLog("Python 检测依赖不完整。若页面能打开但检测失败，请点击“安装 Python 依赖”。");
        AppendLog(result.AllOutput.Trim());
    }

    private async Task InstallPythonDependenciesAsync()
    {
        if (isBusy)
        {
            return;
        }

        var answer = MessageBox.Show(
            "将创建项目内 .venv，并在其中安装 requirements.txt。这个过程可能需要较长时间，并且需要网络。是否继续？",
            "安装 Python 依赖",
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Question);
        if (answer != DialogResult.Yes)
        {
            return;
        }

        isBusy = true;
        installPythonButton.Enabled = false;
        SetStatus("正在安装 Python 依赖...");

        try
        {
            if (!await EnsureVirtualEnvironmentAsync())
            {
                SetStatus("创建 .venv 失败。");
                return;
            }

            var result = await RunProcessAsync(venvPython, "-m pip install -r requirements.txt", projectRoot, TimeSpan.FromMinutes(30));
            if (result.ExitCode == 0)
            {
                SetStatus("Python 依赖安装完成。");
                AppendLog("Python 依赖已安装到项目内 .venv。请重新启动服务后再提交检测。");
            }
            else
            {
                SetStatus("Python 依赖安装失败。");
                AppendLog(result.AllOutput);
            }
        }
        catch (Exception ex)
        {
            SetStatus("Python 依赖安装失败。");
            AppendLog(ex.Message);
        }
        finally
        {
            isBusy = false;
            installPythonButton.Enabled = true;
        }
    }

    private async Task<bool> IsServiceHealthyAsync()
    {
        try
        {
            using var response = await httpClient.GetAsync(HealthUrl);
            if (!response.IsSuccessStatusCode)
            {
                return false;
            }

            var content = await response.Content.ReadAsStringAsync();
            return content.Contains("\"status\":\"ok\"", StringComparison.OrdinalIgnoreCase);
        }
        catch
        {
            return false;
        }
    }

    private async Task<string?> FindCommandAsync(string command)
    {
        try
        {
            var result = await RunProcessAsync("where.exe", command, projectRoot, TimeSpan.FromSeconds(5), logOutput: false);
            if (result.ExitCode == 0)
            {
                return result.Stdout
                    .Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
                    .FirstOrDefault();
            }
        }
        catch
        {
            return null;
        }

        return null;
    }

    private string GetVenvPythonPath()
    {
        return Path.Combine(projectRoot, ".venv", "Scripts", "python.exe");
    }

    private string GetBundledPythonPath()
    {
        return Path.Combine(projectRoot, "runtime", "python", "python.exe");
    }

    private string ResolvePreferredPythonForServer()
    {
        if (File.Exists(bundledPython))
        {
            return bundledPython;
        }

        if (File.Exists(venvPython))
        {
            return venvPython;
        }

        return "python";
    }

    private async Task<bool> EnsureVirtualEnvironmentAsync()
    {
        venvPython = GetVenvPythonPath();
        if (File.Exists(venvPython))
        {
            return true;
        }

        var pythonPath = await FindCommandAsync("python");
        if (string.IsNullOrWhiteSpace(pythonPath))
        {
            AppendLog("未找到系统 Python，无法创建项目内 .venv。");
            return false;
        }

        AppendLog("正在创建项目内 .venv...");
        var result = await RunProcessAsync(pythonPath, "-m venv .venv", projectRoot, TimeSpan.FromMinutes(5));
        if (result.ExitCode != 0)
        {
            AppendLog(result.AllOutput);
            return false;
        }

        return File.Exists(venvPython);
    }

    private async Task<ProcessResult> RunProcessAsync(
        string fileName,
        string arguments,
        string workingDirectory,
        TimeSpan timeout,
        bool logOutput = true)
    {
        var stdout = new StringBuilder();
        var stderr = new StringBuilder();

        var process = new Process
        {
            StartInfo = new ProcessStartInfo
            {
                FileName = fileName,
                Arguments = arguments,
                WorkingDirectory = string.IsNullOrWhiteSpace(workingDirectory) ? Environment.CurrentDirectory : workingDirectory,
                UseShellExecute = false,
                CreateNoWindow = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8,
                StandardErrorEncoding = Encoding.UTF8
            },
            EnableRaisingEvents = true
        };

        process.OutputDataReceived += (_, e) =>
        {
            if (e.Data is null)
            {
                return;
            }

            stdout.AppendLine(e.Data);
            if (logOutput)
            {
                AppendLog(e.Data);
            }
        };

        process.ErrorDataReceived += (_, e) =>
        {
            if (e.Data is null)
            {
                return;
            }

            stderr.AppendLine(e.Data);
            if (logOutput)
            {
                AppendLog(e.Data);
            }
        };

        process.Start();
        process.BeginOutputReadLine();
        process.BeginErrorReadLine();

        using var cts = new CancellationTokenSource(timeout);
        try
        {
            await process.WaitForExitAsync(cts.Token);
        }
        catch (OperationCanceledException)
        {
            try
            {
                process.Kill(entireProcessTree: true);
            }
            catch
            {
                // Best-effort cleanup.
            }

            return new ProcessResult(-1, stdout.ToString(), stderr + Environment.NewLine + "命令执行超时。");
        }

        return new ProcessResult(process.ExitCode, stdout.ToString(), stderr.ToString());
    }

    private static string FindProjectRoot()
    {
        var candidates = new[]
        {
            AppContext.BaseDirectory,
            Environment.CurrentDirectory
        };

        foreach (var candidate in candidates)
        {
            var directory = new DirectoryInfo(candidate);
            while (directory is not null)
            {
                var serverFile = Path.Combine(directory.FullName, "src", "server.js");
                var packageFile = Path.Combine(directory.FullName, "package.json");
                if (File.Exists(serverFile) && File.Exists(packageFile))
                {
                    return directory.FullName;
                }

                directory = directory.Parent;
            }
        }

        return "";
    }

    private void OpenBrowser()
    {
        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = AppUrl,
                UseShellExecute = true
            });
        }
        catch (Exception ex)
        {
            AppendLog($"打开浏览器失败: {ex.Message}");
        }
    }

    private void StopOwnedServer()
    {
        if (!ownsServerProcess || serverProcess is null)
        {
            AppendLog("当前服务不是由本启动器启动的，未执行停止操作。");
            return;
        }

        try
        {
            if (!serverProcess.HasExited)
            {
                serverProcess.Kill(entireProcessTree: true);
                serverProcess.WaitForExit(3000);
            }
        }
        catch (Exception ex)
        {
            AppendLog($"停止服务失败: {ex.Message}");
        }
        finally
        {
            ownsServerProcess = false;
            serverProcess = null;
            stopButton.Enabled = false;
            SetStatus("后端服务已停止。");
        }
    }

    private void ToggleButtons(bool serviceReady)
    {
        if (InvokeRequired)
        {
            BeginInvoke(() => ToggleButtons(serviceReady));
            return;
        }

        openButton.Enabled = serviceReady;
        stopButton.Enabled = ownsServerProcess && serviceReady;
        restartButton.Enabled = true;
    }

    private void SetStatus(string message)
    {
        if (InvokeRequired)
        {
            BeginInvoke(() => SetStatus(message));
            return;
        }

        statusLabel.Text = message;
    }

    private void AppendLog(string? message)
    {
        if (string.IsNullOrWhiteSpace(message))
        {
            return;
        }

        if (InvokeRequired)
        {
            BeginInvoke(() => AppendLog(message));
            return;
        }

        logBox.AppendText($"[{DateTime.Now:HH:mm:ss}] {message}{Environment.NewLine}");
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (!ownsServerProcess || serverProcess is null || serverProcess.HasExited)
        {
            return;
        }

        StopOwnedServer();
    }

    private sealed record ProcessResult(int ExitCode, string Stdout, string Stderr)
    {
        public string AllOutput => $"{Stdout}{Environment.NewLine}{Stderr}";
    }
}
