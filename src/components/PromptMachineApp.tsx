"use client";

import React, { useState, useEffect, useCallback, useRef, useLayoutEffect } from "react";
import { Pencil, Plus, Sparkles, Save, Clock, ChevronRight, ChevronUp, ChevronDown, Copy, Undo2, Settings, Download, Upload, Trash2, Check, ClipboardPaste, Mic, MicOff, Palette, CornerDownLeft, File, Folder, Keyboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";

interface PromptEntry {
  id: string;
  text: string;
  createdAt: number;
}

interface TabNode {
  id: string;
  name: string;
  content: string;
  children: TabNode[];
  prompts: PromptEntry[];
}

// WICHTIG: Diesen Namen nie ändern, sonst sieht die App für bestehende Nutzer leer aus.
// Ältere Versionen (promptmachine-v1 … v17) werden beim Start automatisch übernommen.
const STORAGE_KEY = "promptmachine-v18";
const LEGACY_STORAGE_KEY_PATTERN = /^promptmachine-v(\d+)$/;
const THEME_KEY = "promptmachine-theme";
const ACTIVE_PATH_KEY = "promptmachine-active-path";
const BACKUP_DATE_KEY = "promptmachine-last-backup";
const BACKUP_TS_KEY = "promptmachine-last-backup-ts";
const BACKUP_REMINDER_DAYS = 14;

// Holt die Daten aus dem festen Speicher-Namen oder, falls leer, aus der neuesten Altversion.
const loadStoredHierarchy = (): string | null => {
  const current = localStorage.getItem(STORAGE_KEY);
  if (current) return current;
  let best: { version: number; key: string } | null = null;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    const match = key?.match(LEGACY_STORAGE_KEY_PATTERN);
    if (key && match && key !== STORAGE_KEY) {
      const version = Number(match[1]);
      if (!best || version > best.version) best = { version, key };
    }
  }
  return best ? localStorage.getItem(best.key) : null;
};

// Prüft, ob eine Backup-Datei wirklich eine Promptmachine-Tab-Struktur enthält.
const isValidHierarchy = (value: unknown): value is TabNode[] => {
  const isNode = (node: any): boolean =>
    node && typeof node === "object" &&
    typeof node.id === "string" && typeof node.name === "string" &&
    Array.isArray(node.children) && node.children.every(isNode);
  return Array.isArray(value) && value.length > 0 && value.every(isNode);
};

// Ergänzt fehlende Felder, damit auch ältere Backups sauber laufen.
const normalizeHierarchy = (nodes: TabNode[]): TabNode[] =>
  nodes.map((node) => ({
    id: node.id,
    name: node.name,
    content: typeof node.content === "string" ? node.content : "",
    prompts: Array.isArray(node.prompts) ? node.prompts : [],
    children: normalizeHierarchy(node.children),
  }));

const hasAnyContent = (nodes: TabNode[]): boolean =>
  nodes.some((node) => node.content.trim() !== "" || node.prompts.length > 0 || hasAnyContent(node.children));

const THEMES = [
  { name: "Standard Blau", hsl: "219 64% 52%" },
  { name: "Königlich Violett", hsl: "262 83% 58%" },
  { name: "Smaragd Grün", hsl: "142 71% 45%" },
  { name: "Rubin Rot", hsl: "346 84% 61%" },
  { name: "Sonnen Orange", hsl: "24 95% 53%" },
];

const createDefaultNode = (name: string): TabNode => ({
  id: Math.random().toString(36).substring(7),
  name,
  content: "",
  children: [],
  prompts: [],
});

export function PromptMachineApp() {
  const [hierarchy, setHierarchy] = useState<TabNode[]>([]);
  const [pastStates, setPastStates] = useState<TabNode[][]>([]);
  const [activePath, setActivePath] = useState<string[]>([]);
  const [isRenameMode, setIsRenameMode] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isNavCollapsed, setIsNavCollapsed] = useState(false);
  const [currentTheme, setCurrentTheme] = useState(THEMES[0].hsl);
  const [isListening, setIsListening] = useState(false);
  const [lastBackupDate, setLastBackupDate] = useState<string | null>(null);
  const [isKeyboardActive, setIsKeyboardActive] = useState(false);
  const [lastBackupTs, setLastBackupTs] = useState<number | null>(null);
  const [isBackupReminderDismissed, setIsBackupReminderDismissed] = useState(false);

  const recognitionRef = useRef<any>(null);
  const isListeningRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);

  const saveToHistory = useCallback(() => {
    setPastStates(prev => [...prev.slice(-19), JSON.parse(JSON.stringify(hierarchy))]);
  }, [hierarchy]);

  const handleUndo = () => {
    if (pastStates.length === 0) return;
    const previous = pastStates[pastStates.length - 1];
    setPastStates(prev => prev.slice(0, -1));
    setHierarchy(previous);
  };

  useLayoutEffect(() => {
    if (!isRenameMode && textareaRef.current && isLoaded) {
      textareaRef.current.focus({ preventScroll: true });
      
      if (pendingSelectionRef.current) {
        const { start, end } = pendingSelectionRef.current;
        textareaRef.current.setSelectionRange(start, end);
        
        const textarea = textareaRef.current;
        const isAtBottom = textarea.scrollHeight - textarea.scrollTop <= textarea.clientHeight + 100;
        if (isAtBottom) {
          textarea.scrollTop = textarea.scrollHeight;
        }
        
        pendingSelectionRef.current = null;
      }
    }
  }, [hierarchy, isRenameMode, isLoaded]);

  useEffect(() => {
    if (isLoaded && !isRenameMode && textareaRef.current) {
      textareaRef.current.focus({ preventScroll: true });
    }
  }, [activePath, isLoaded, isRenameMode]);

  useEffect(() => {
    // Den Browser bitten, die Daten nie automatisch aufzuräumen.
    // Bei installierten Apps auf Android gewährt Chrome das in der Regel automatisch.
    navigator.storage?.persist?.().catch(() => {});

    const saved = loadStoredHierarchy();
    const savedTheme = localStorage.getItem(THEME_KEY);
    const savedPath = localStorage.getItem(ACTIVE_PATH_KEY);
    const savedBackup = localStorage.getItem(BACKUP_DATE_KEY);
    const savedBackupTs = Number(localStorage.getItem(BACKUP_TS_KEY));
    if (savedBackupTs > 0) setLastBackupTs(savedBackupTs);

    if (savedTheme) {
      setCurrentTheme(savedTheme);
      document.documentElement.style.setProperty('--primary', savedTheme);
      document.documentElement.style.setProperty('--ring', savedTheme);
    }

    if (savedBackup) {
      setLastBackupDate(savedBackup);
    }

    if (saved) {
      try {
        const raw = JSON.parse(saved);
        if (!isValidHierarchy(raw)) throw new Error("Ungültige Daten");
        const parsed = normalizeHierarchy(raw);
        setHierarchy(parsed);
        
        if (savedPath) {
          try {
            const parsedPath = JSON.parse(savedPath);
            setActivePath(parsedPath);
          } catch (e) {
            if (parsed.length > 0) setActivePath([parsed[0].id]);
          }
        } else if (parsed.length > 0) {
          setActivePath([parsed[0].id]);
        }
      } catch (e) {
        const initial = [createDefaultNode("Haupt-Tab")];
        setHierarchy(initial);
        setActivePath([initial[0].id]);
      }
    } else {
      const initial = [createDefaultNode("Haupt-Tab")];
      setHierarchy(initial);
      setActivePath([initial[0].id]);
    }
    setIsLoaded(true);
  }, []);

  useEffect(() => {
    if (isLoaded) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(hierarchy));
    }
  }, [hierarchy, isLoaded]);

  useEffect(() => {
    if (isLoaded && activePath.length > 0) {
      localStorage.setItem(ACTIVE_PATH_KEY, JSON.stringify(activePath));
      setIsKeyboardActive(false); 
    }
  }, [activePath, isLoaded]);

  const handleThemeChange = (hsl: string) => {
    setCurrentTheme(hsl);
    localStorage.setItem(THEME_KEY, hsl);
    document.documentElement.style.setProperty('--primary', hsl);
    document.documentElement.style.setProperty('--ring', hsl);
  };

  const handleExport = () => {
    const data = JSON.stringify(hierarchy, null, 2);
    const blob = new Blob([data], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    
    a.href = url;
    a.download = `promptmachine-backup-${new Date().toISOString().split('T')[0]}.json`;
    a.click();
    // Erst später freigeben, sonst bricht der Download auf manchen Android-Geräten ab.
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    
    const now = Date.now();
    const dateStr = new Date(now).toLocaleString('de-DE');
    setLastBackupDate(dateStr);
    setLastBackupTs(now);
    localStorage.setItem(BACKUP_DATE_KEY, dateStr);
    localStorage.setItem(BACKUP_TS_KEY, String(now));
  };

  const handleImport = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const json = JSON.parse(event.target?.result as string);
        if (!isValidHierarchy(json)) {
          alert("Diese Datei ist kein Promptmachine-Backup.");
          return;
        }
        if (hasAnyContent(hierarchy) && !confirm("Backup laden? Die aktuellen Tabs werden dadurch ersetzt (mit „Rückgängig“ wiederherstellbar).")) {
          return;
        }
        const imported = normalizeHierarchy(json);
        saveToHistory();
        setHierarchy(imported);
        setActivePath([imported[0].id]);
      } catch (error) {
        alert("Fehler beim Importieren der Datei.");
      } finally {
        // Erlaubt, dieselbe Datei später noch einmal zu laden.
        input.value = "";
      }
    };
    reader.readAsText(file);
  };

  const isBackupDue =
    isLoaded &&
    !isBackupReminderDismissed &&
    hasAnyContent(hierarchy) &&
    (lastBackupTs === null || Date.now() - lastBackupTs > BACKUP_REMINDER_DAYS * 24 * 60 * 60 * 1000);

  const findNodeByPath = useCallback((path: string[]): TabNode | null => {
    let list = hierarchy;
    let current: TabNode | null = null;
    for (const id of path) {
      current = list.find((node) => node.id === id) || null;
      if (!current) return null;
      list = current.children;
    }
    return current;
  }, [hierarchy]);

  const handleTabClick = (path: string[]) => {
    const node = findNodeByPath(path);
    if (node && node.children && node.children.length > 0) {
      setActivePath([...path, node.children[0].id]);
    } else {
      setActivePath(path);
    }
  };

  useEffect(() => {
    if (!isLoaded || hierarchy.length === 0) return;

    const findInNodes = (nodes: TabNode[], targetId: string): boolean => {
      for (const node of nodes) {
        if (node.id === targetId) return true;
        if (findInNodes(node.children, targetId)) return true;
      }
      return false;
    };

    const validPath = activePath.filter(id => findInNodes(hierarchy, id));

    if (validPath.length !== activePath.length || validPath.length === 0) {
      if (hierarchy.length > 0) {
        setActivePath([hierarchy[0].id]);
      }
    }
  }, [hierarchy, isLoaded, activePath]);

  const updateNodeAtCurrentPath = useCallback((updates: Partial<TabNode>) => {
    setHierarchy(prev => {
      const newHierarchy = JSON.parse(JSON.stringify(prev));
      let list = newHierarchy;
      let current: TabNode | null = null;

      for (const id of activePath) {
        current = list.find((node: TabNode) => node.id === id);
        if (!current) return prev;
        if (id === activePath[activePath.length - 1]) {
          Object.assign(current, updates);
        }
        list = current.children;
      }
      return newHierarchy;
    });
  }, [activePath]);

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
  };

  const toggleListening = () => {
    if (!recognitionRef.current) {
      alert("Spracherkennung wird von diesem Browser nicht unterstützt.");
      return;
    }

    if (isListening) {
      isListeningRef.current = false;
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      try {
        isListeningRef.current = true;
        recognitionRef.current.start();
        setIsListening(true);
      } catch (e) {
        isListeningRef.current = false;
        setIsListening(false);
      }
    }
  };

  const handleSavePrompt = () => {
    const currentNode = findNodeByPath(activePath);
    if (!currentNode || !currentNode.content.trim()) return;

    if (isListening) {
      toggleListening();
    }

    saveToHistory();
    const textToSave = currentNode.content;
    const newPrompt: PromptEntry = {
      id: Math.random().toString(36).substring(7),
      text: textToSave,
      createdAt: Date.now(),
    };

    updateNodeAtCurrentPath({
      prompts: [newPrompt, ...(currentNode.prompts || [])],
      content: "", 
    });

    handleCopy(textToSave);
  };

  const handleLoadPrompt = (text: string) => {
    updateNodeAtCurrentPath({ content: text });
    pendingSelectionRef.current = { start: text.length, end: text.length };
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeletePrompt = (promptId: string) => {
    const node = findNodeByPath(activePath);
    if (!node) return;

    saveToHistory();
    const updatedPrompts = node.prompts.filter(p => p.id !== promptId);
    updateNodeAtCurrentPath({ prompts: updatedPrompts });
  };

  const handlePasteFromClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        const node = findNodeByPath(activePath);
        if (node) {
          const textarea = textareaRef.current;
          if (textarea) {
            const start = textarea.selectionStart;
            const end = textarea.selectionEnd;
            const currentContent = node.content || "";
            const before = currentContent.substring(0, start);
            const after = currentContent.substring(end);
            const newContent = before + text + after;
            
            pendingSelectionRef.current = { start: start + text.length, end: start + text.length };
            updateNodeAtCurrentPath({ content: newContent });
          } else {
            const newContent = (node.content || "") + text;
            pendingSelectionRef.current = { start: newContent.length, end: newContent.length };
            updateNodeAtCurrentPath({ content: newContent });
          }
        }
      }
    } catch (err) {}
  };

  const handleClearEditor = () => {
    updateNodeAtCurrentPath({ content: "" });
  };

  const handleEnterWithDot = () => {
    const textarea = textareaRef.current;
    const currentNode = findNodeByPath(activePath);
    if (!textarea || !currentNode) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const currentContent = currentNode.content || "";

    const before = currentContent.substring(0, start);
    const after = currentContent.substring(end);
    
    let insertion = ".\n";
    if (before.endsWith("\n") || before.endsWith(".")) {
      insertion = "\n";
    }
    
    const newContent = before + insertion + after;
    pendingSelectionRef.current = { start: start + insertion.length, end: start + insertion.length };

    updateNodeAtCurrentPath({ content: newContent });
  };

  useEffect(() => {
    if (typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window)) {
      const SpeechRecognition = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
      recognitionRef.current = new SpeechRecognition();
      recognitionRef.current.continuous = true;
      recognitionRef.current.interimResults = false;
      recognitionRef.current.lang = 'de-DE';

      recognitionRef.current.onresult = (event: any) => {
        let finalTranscript = '';
        for (let i = event.resultIndex; i < event.results.length; ++i) {
          if (event.results[i].isFinal) {
            finalTranscript += event.results[i][0].transcript;
          }
        }
        
        if (finalTranscript) {
          const transcriptToInsert = finalTranscript.trim();
          setHierarchy(prev => {
            const newHierarchy = JSON.parse(JSON.stringify(prev));
            let list = newHierarchy;
            let current: TabNode | null = null;

            for (const id of activePath) {
              current = list.find((node: TabNode) => node.id === id);
              if (!current) return prev;
              if (id === activePath[activePath.length - 1]) {
                const existingContent = current.content || "";
                const textarea = textareaRef.current;
                
                if (textarea) {
                  const start = textarea.selectionStart;
                  const end = textarea.selectionEnd;
                  
                  const before = existingContent.substring(0, start);
                  const after = existingContent.substring(end);
                  
                  const needsLeadingSpace = before.length > 0 && !before.endsWith(' ') && !before.endsWith('\n');
                  const needsTrailingSpace = after.length > 0 && !after.startsWith(' ') && !after.startsWith('\n');
                  
                  const insertion = (needsLeadingSpace ? " " : "") + transcriptToInsert + (needsTrailingSpace ? " " : "");
                  current.content = before + insertion + after;
                  pendingSelectionRef.current = { start: start + insertion.length, end: start + insertion.length };
                } else {
                  current.content = existingContent + (existingContent ? " " : "") + transcriptToInsert;
                  pendingSelectionRef.current = { start: current.content.length, end: current.content.length };
                }
              }
              list = current.children;
            }
            return newHierarchy;
          });
        }
      };

      recognitionRef.current.onend = () => {
        if (isListeningRef.current) {
          try {
            recognitionRef.current.start();
          } catch (e) {}
        }
      };
    }

    return () => {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
      }
    };
  }, [activePath]);

  const handleAddTabAtLevel = (levelIndex: number) => {
    saveToHistory();
    setHierarchy(prev => {
      const newHierarchy = JSON.parse(JSON.stringify(prev));
      const pathUntilParent = activePath.slice(0, levelIndex);
      
      let list = newHierarchy;
      let parent: TabNode | null = null;

      for (const id of pathUntilParent) {
        parent = list.find((node: TabNode) => node.id === id);
        if (!parent) return prev;
        list = parent.children;
      }

      const newNode = createDefaultNode(`Tab ${list.length + 1}`);
      list.push(newNode);
      
      setTimeout(() => setActivePath([...pathUntilParent, newNode.id]), 0);
      return newHierarchy;
    });
  };

  const handleAddChild = (parentId: string, pathUntilParent: string[]) => {
    saveToHistory();
    setHierarchy(prev => {
      const newHierarchy = JSON.parse(JSON.stringify(prev));
      let list = newHierarchy;
      let parent: TabNode | null = null;

      for (const id of pathUntilParent) {
        parent = list.find((node: TabNode) => node.id === id);
        if (!parent) return prev;
        list = parent.children;
      }

      if (parent) {
        const newNode = createDefaultNode(`Tab ${parent.children.length + 1}`);
        parent.children.push(newNode);
        setTimeout(() => setActivePath([...pathUntilParent, newNode.id]), 0);
      }
      return newHierarchy;
    });
  };

  const handleRenameTab = (id: string, newName: string) => {
    setHierarchy(prev => {
      const updateRecursively = (nodes: TabNode[]): TabNode[] => {
        return nodes.map(node => {
          if (node.id === id) return { ...node, name: newName };
          return { ...node, children: updateRecursively(node.children) };
        });
      };
      return updateRecursively(prev);
    });
  };

  const handleDeleteTab = (id: string) => {
    saveToHistory();
    setHierarchy(prev => {
      const removeRecursively = (nodes: TabNode[]): TabNode[] => {
        return nodes
          .filter(node => node.id !== id)
          .map(node => ({
            ...node,
            children: removeRecursively(node.children)
          }));
      };
      const newHierarchy = removeRecursively(prev);
      if (newHierarchy.length === 0) {
        return [createDefaultNode("Haupt-Tab")];
      }
      return newHierarchy;
    });
  };

  const currentNode = findNodeByPath(activePath);

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-foreground transition-all duration-700">
      <header className={cn(
        "flex items-center justify-between px-6 py-4 bg-white border-b shadow-sm sticky top-0 z-50 transition-all duration-700",
        isRenameMode && "grayscale"
      )}>
        <div className="flex items-center gap-2">
          <div className="bg-primary p-2 rounded-lg transition-colors">
            <Sparkles className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-2xl font-headline font-bold text-slate-800 tracking-tight">
            Promptmachine
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={handleUndo}
            disabled={pastStates.length === 0}
            title="Letzte Aktion rückgängig machen"
            className="text-slate-500 hover:text-primary transition-colors"
          >
            <Undo2 className="w-5 h-5" />
          </Button>

          <Dialog>
            <DialogTrigger asChild>
              <Button variant="outline" size="icon" title="Einstellungen">
                <Settings className="w-5 h-5 text-slate-500" />
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <div className="flex justify-between items-start mb-2">
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button variant="link" className="p-0 h-auto text-xs text-slate-400 hover:text-primary transition-colors">
                        Tutorial/Credits
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="max-w-md">
                      <DialogHeader>
                        <DialogTitle>Tutorial & Credits</DialogTitle>
                      </DialogHeader>
                      <div className="space-y-4 py-4 text-sm leading-relaxed text-slate-600">
                        <p>Diese App soll es vereinfachen Promts zu erstellen und nach deinen Bedürfnissen zu sortieren.</p>
                        <div className="space-y-2">
                          <p>Benenne die Tabs der erste Reihe z.B.:</p>
                          <p className="font-bold text-primary px-3 py-1 bg-slate-100 rounded-md">Musik Apps Videos</p>
                        </div>
                        <p>und erstelle im nächsten Balken wieder Tabs und benenne sie z.B. nach den benutzen Programmen und die Tabs des nächsten Balken mit dem Namen deiner Projekte.</p>
                        <div className="pt-6 border-t font-bold text-center text-slate-800">
                          Diese App wurde erstellt von NOTRONEXUS
                        </div>
                      </div>
                    </DialogContent>
                  </Dialog>
                  <span className="text-[10px] text-slate-300 font-mono">v1.3.0</span>
                </div>
                <DialogTitle>App Einstellungen</DialogTitle>
                <DialogDescription>
                  Verwalte deine Daten und das Aussehen der App.
                </DialogDescription>
              </DialogHeader>
              
              <div className="grid gap-6 py-4">
                <div className="space-y-4">
                  <Label className="flex items-center gap-2"><Palette className="w-4 h-4" /> Farbschema</Label>
                  <div className="grid grid-cols-5 gap-2">
                    {THEMES.map((theme) => (
                      <button
                        key={theme.name}
                        onClick={() => handleThemeChange(theme.hsl)}
                        className={cn(
                          "w-full aspect-square rounded-full border-2 transition-all",
                          currentTheme === theme.hsl ? "border-slate-900 scale-110" : "border-transparent opacity-70 hover:opacity-100"
                        )}
                        style={{ backgroundColor: `hsl(${theme.hsl})` }}
                        title={theme.name}
                      />
                    ))}
                  </div>
                </div>

                <div className="space-y-3">
                  <Label className="flex items-center gap-2 text-slate-500 font-medium">
                    <Clock className="w-4 h-4" /> 
                    {lastBackupDate ? `Letztes Backup: ${lastBackupDate}` : "Noch keine Sicherung"}
                  </Label>
                  <div className="grid grid-cols-2 gap-2">
                    <Button variant="outline" onClick={handleExport} className="w-full">
                      <Download className="w-4 h-4 mr-2" /> Backup speichern
                    </Button>
                    <Button variant="outline" onClick={() => fileInputRef.current?.click()} className="w-full">
                      <Upload className="w-4 h-4 mr-2" /> Backup laden
                    </Button>
                    <input
                      type="file"
                      ref={fileInputRef}
                      className="hidden"
                      accept="application/json,.json,text/plain"
                      onChange={handleImport}
                    />
                  </div>
                </div>
              </div>
            </DialogContent>
          </Dialog>

          <Button
            variant={isRenameMode ? "default" : "outline"}
            size="icon"
            onClick={() => setIsRenameMode(!isRenameMode)}
            title="Tabs bearbeiten / Löschen"
            className={cn(isRenameMode && "bg-accent hover:bg-accent/90")}
          >
            <Pencil className="w-5 h-5" />
          </Button>
        </div>
      </header>

      {isBackupDue && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-3 bg-amber-50 border-b border-amber-200 text-sm text-amber-900">
          <span className="flex items-center gap-2">
            <Save className="w-4 h-4 flex-shrink-0" />
            {lastBackupTs === null
              ? "Du hast noch kein Backup gemacht. Deine Daten liegen nur auf diesem Gerät."
              : `Dein letztes Backup ist älter als ${BACKUP_REMINDER_DAYS} Tage.`}
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setIsBackupReminderDismissed(true)} className="text-amber-900 hover:bg-amber-100">
              Später
            </Button>
            <Button size="sm" onClick={handleExport} className="bg-amber-600 hover:bg-amber-700 text-white">
              <Download className="w-4 h-4 mr-1" /> Backup speichern
            </Button>
          </div>
        </div>
      )}

      <nav className={cn(
        "bg-white sticky top-[73px] z-40 transition-all duration-300 shadow-sm border-b",
        isNavCollapsed ? "h-2 border-b-4 border-slate-300" : "min-h-[72px]"
      )}>
        <div className={cn("flex flex-col", isNavCollapsed && "hidden")}>
          {Array.from({ length: activePath.length }).map((_, index) => (
            <TabRow
              key={index}
              level={index}
              hierarchy={hierarchy}
              activePath={activePath}
              onTabClick={handleTabClick}
              onAdd={() => handleAddTabAtLevel(index)}
              onAddChild={handleAddChild}
              isRenameMode={isRenameMode}
              onRename={handleRenameTab}
              onDelete={handleDeleteTab}
              setIsRenameMode={setIsRenameMode}
              saveToHistory={saveToHistory}
            />
          ))}
        </div>
        
        <div className="absolute left-1/2 -bottom-10 -translate-x-1/2 flex items-center z-[60]">
          <Button
            variant="secondary"
            size="icon"
            onClick={() => setIsNavCollapsed(!isNavCollapsed)}
            className="w-14 h-10 rounded-full shadow-2xl border-4 border-white bg-primary hover:bg-primary/90 hover:scale-110 transition-all flex items-center justify-center ring-4 ring-primary/10"
            title={isNavCollapsed ? "Tabs ausklappen" : "Tabs einklappen"}
          >
            {isNavCollapsed ? (
              <ChevronDown className="w-6 h-6 text-white" />
            ) : (
              <ChevronUp className="w-6 h-6 text-white" />
            )}
          </Button>
        </div>
      </nav>

      <main className={cn(
        "flex-1 p-6 max-w-6xl mx-auto w-full pt-10 transition-all duration-700",
        isRenameMode && "grayscale"
      )}>
        {currentNode ? (
          <div className="flex flex-col gap-10">
            <div className="flex flex-col gap-4">
              <div className="bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden min-h-[500px] flex flex-col relative group/editor">
                <div className="absolute top-4 right-4 z-10 flex flex-col gap-2 opacity-70 group-hover/editor:opacity-100 transition-opacity">
                  <Button
                    variant="secondary"
                    size="icon"
                    className="h-10 w-10 rounded-full shadow-md bg-white/90 backdrop-blur-sm border border-slate-200 text-destructive hover:bg-destructive/10"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => { e.stopPropagation(); handleClearEditor(); }}
                    title="Editor leeren"
                  >
                    <Trash2 className="w-5 h-5" />
                  </Button>

                  <Button
                    variant="secondary"
                    size="icon"
                    className={cn(
                      "h-10 w-10 rounded-full shadow-md bg-white/90 backdrop-blur-sm border border-slate-200 transition-all",
                      isListening ? "text-red-500 animate-pulse border-red-200" : "text-slate-500 hover:text-primary"
                    )}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => { e.stopPropagation(); toggleListening(); }}
                    title={isListening ? "Sprachaufnahme stoppen" : "Sprachaufnahme starten"}
                  >
                    {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                  </Button>

                  <Button
                    variant="secondary"
                    size="icon"
                    className="h-10 w-10 rounded-full shadow-md bg-white/90 backdrop-blur-sm border border-slate-200 text-slate-500 hover:text-primary transition-all"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => { e.stopPropagation(); handleEnterWithDot(); }}
                    title="Punkt & Neue Zeile"
                  >
                    <CornerDownLeft className="w-5 h-5" />
                  </Button>
                </div>

                <div className="absolute top-1/2 -translate-y-1/2 right-4 z-10 flex flex-col gap-4 opacity-80 group-hover/editor:opacity-100 transition-opacity">
                  <Button
                    variant="secondary"
                    size="icon"
                    className="h-12 w-12 rounded-full shadow-lg bg-white border-2 border-slate-100 hover:bg-slate-50 hover:scale-110 transition-all"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => { e.stopPropagation(); handlePasteFromClipboard(); }}
                    title="An Cursorposition einfügen"
                  >
                    <ClipboardPaste className="w-6 h-6 text-slate-600" />
                  </Button>
                  
                  <Button
                    variant="default"
                    size="icon"
                    className="h-12 w-12 rounded-full shadow-lg bg-primary hover:scale-110 transition-all flex items-center justify-center relative"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => { e.stopPropagation(); handleSavePrompt(); }}
                    disabled={!currentNode.content.trim()}
                    title="Speichern & Kopieren"
                  >
                    <Save className="w-5 h-5 text-white absolute -translate-x-1 -translate-y-1" />
                    <Copy className="w-3 h-3 text-white absolute translate-x-2 translate-y-2 opacity-80" />
                  </Button>

                  <Button
                    variant="secondary"
                    size="icon"
                    className={cn(
                      "h-12 w-12 rounded-full shadow-lg transition-all flex items-center justify-center",
                      isKeyboardActive ? "bg-primary text-white" : "bg-white border-2 border-slate-100 text-slate-600 hover:bg-slate-50"
                    )}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      const nextState = !isKeyboardActive;
                      setIsKeyboardActive(nextState);
                      if (nextState && textareaRef.current) {
                        textareaRef.current.focus();
                      }
                    }}
                    title="Tastatur öffnen/schließen"
                  >
                    <Keyboard className="w-6 h-6" />
                  </Button>
                </div>

                <Textarea
                  ref={textareaRef}
                  className="flex-1 w-full p-8 pr-20 text-xl font-body resize-none border-none focus-visible:ring-0 bg-transparent placeholder:text-slate-300 leading-relaxed overflow-y-auto"
                  placeholder={`In "${currentNode.name}" schreiben...`}
                  value={currentNode.content}
                  inputMode={isKeyboardActive ? "text" : "none"}
                  disabled={isRenameMode}
                  onChange={(e) => {
                    const target = e.target as HTMLTextAreaElement;
                    updateNodeAtCurrentPath({ content: target.value });
                  }}
                  onInput={(e) => {
                    const target = e.target as HTMLTextAreaElement;
                    const isAtBottom = target.scrollHeight - target.scrollTop <= target.clientHeight + 100;
                    if (isAtBottom) {
                      target.scrollTop = target.scrollHeight;
                    }
                  }}
                />
                
                <div className="p-4 bg-slate-50/80 border-t flex flex-col gap-4">
                  <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-2 text-sm text-slate-400 font-medium overflow-x-auto whitespace-nowrap py-1 w-full sm:w-auto">
                      {activePath.map((id, idx) => {
                        const node = findNodeByPath(activePath.slice(0, idx + 1));
                        return (
                          <React.Fragment key={id}>
                            <span className={idx === activePath.length - 1 ? "text-accent font-bold" : ""}>
                              {node?.name}
                            </span>
                            {idx < activePath.length - 1 && <ChevronRight className="w-4 h-4 flex-shrink-0" />}
                          </React.Fragment>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-6 pb-20">
              <div className="flex items-center gap-3 px-2 border-b border-slate-200 pb-4">
                <Clock className="w-6 h-6 text-slate-400" />
                <h2 className="text-xl font-headline font-bold text-slate-700">
                  Verlauf
                </h2>
                <span className="ml-auto bg-slate-200 text-slate-600 px-3 py-1 rounded-full text-xs font-bold">
                  {currentNode.prompts?.length || 0} Einträge
                </span>
              </div>
              
              <div className="grid gap-6">
                {currentNode.prompts && currentNode.prompts.length > 0 ? (
                  currentNode.prompts.map((prompt) => (
                    <Card key={prompt.id} className="p-6 hover:shadow-lg transition-all border-slate-200 bg-white group overflow-hidden">
                      <div className="flex justify-between items-center mb-4 gap-2 flex-wrap">
                        <div className="flex items-center gap-2 text-slate-400">
                          <Clock className="w-3 h-3" />
                          <span className="text-xs font-medium">
                            {new Date(prompt.createdAt).toLocaleString('de-DE')}
                          </span>
                        </div>
                        <div className="flex gap-2">
                          <Button 
                            variant="secondary" 
                            size="icon" 
                            onClick={() => handleLoadPrompt(prompt.text)}
                            className="h-8 w-8 rounded-full shadow-sm hover:scale-110 transition-transform"
                            title="Bearbeiten"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </Button>
                          <Button 
                            variant="outline" 
                            size="sm" 
                            onClick={() => handleCopy(prompt.text)}
                            className="h-8 px-3 text-accent border-accent hover:bg-accent hover:text-white rounded-full transition-all"
                          >
                            <Copy className="w-3 h-3 mr-2" />
                            Kopieren
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="icon" 
                            onClick={() => handleDeletePrompt(prompt.id)}
                            className="h-8 w-8 rounded-full text-slate-400 hover:text-destructive hover:bg-destructive/10 transition-all"
                            title="Prompt löschen"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </div>
                      <p className="text-slate-700 whitespace-pre-wrap font-body text-lg leading-relaxed break-words max-w-full">
                        {prompt.text}
                      </p>
                    </Card>
                  ))
                ) : (
                  <div className="flex flex-col items-center justify-center py-20 bg-white rounded-2xl border border-dashed border-slate-300 text-slate-400">
                    <Save className="w-12 h-12 mb-4 opacity-20" />
                    <p className="text-lg">Noch keine gespeicherten Prompts für diesen Tab.</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center justify-center h-[60vh] text-slate-400">
            Wähle einen Tab aus, um den Editor zu starten.
          </div>
        )}
      </main>
    </div>
  );
}

interface TabRowProps {
  level: number;
  hierarchy: TabNode[];
  activePath: string[];
  onTabClick: (path: string[]) => void;
  onAdd: () => void;
  onAddChild: (parentId: string, pathUntilParent: string[]) => void;
  isRenameMode: boolean;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  setIsRenameMode: (val: boolean) => void;
  saveToHistory: () => void;
}

function TabRow({
  level,
  hierarchy,
  activePath,
  onTabClick,
  onAdd,
  onAddChild,
  isRenameMode,
  onRename,
  onDelete,
  setIsRenameMode,
  saveToHistory,
}: TabRowProps) {
  let tabsToShow: TabNode[] = [];
  if (level === 0) {
    tabsToShow = hierarchy;
  } else {
    const parentId = activePath[level - 1];
    if (!parentId) return null;

    const findInNodes = (nodes: TabNode[], targetId: string): TabNode | null => {
      for (const node of nodes) {
        if (node.id === targetId) return node;
        const found = findInNodes(node.children, targetId);
        if (found) return found;
      }
      return null;
    };

    const parent = findInNodes(hierarchy, parentId);
    if (!parent) return null;
    tabsToShow = parent.children;
  }

  if (tabsToShow.length === 0 && level > 0) return null;

  return (
    <div className={cn(
      "flex items-center overflow-x-auto whitespace-nowrap scrollbar-hide px-4 border-b last:border-b-0 transition-all duration-700",
      level > 0 ? "bg-slate-50/80 min-h-[64px]" : "bg-white min-h-[72px]"
    )}>
      <div className="flex items-center gap-1">
        {tabsToShow.map((tab) => {
          const isActive = activePath[level] === tab.id;
          const fullPath = [...activePath.slice(0, level), tab.id];
          const subTabsCount = tab.children?.length || 0;
          const promptCount = tab.prompts?.length || 0;
          
          return (
            <div key={tab.id} className="relative flex items-center shrink-0 group/tab">
              <div
                onClick={() => onTabClick(fullPath)}
                className={cn(
                  "flex items-center gap-3 px-6 transition-all duration-700 border-b-2 font-medium text-sm select-none cursor-pointer",
                  isActive
                    ? "bg-accent/10 text-accent border-accent"
                    : "border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/50",
                  level === 0 ? "h-[72px]" : "h-[64px]",
                  !isRenameMode && "pr-12",
                )}
              >
                <div className={cn("flex flex-col gap-1 items-center justify-center -ml-2 mr-1 transition-all", isRenameMode && "grayscale")}>
                  <div className="relative flex items-center justify-center h-5 w-5" title={`${promptCount} Prompts`}>
                    <File className="w-5 h-5 text-primary" strokeWidth={2} />
                    <span className="absolute mt-0.5 text-[9px] font-bold text-primary leading-none">
                      {promptCount}
                    </span>
                  </div>
                  <div className="relative flex items-center justify-center h-5 w-5" title={`${subTabsCount} Unter-Tabs`}>
                    <Folder className="w-5 h-5 text-amber-600" strokeWidth={2.5} />
                    <span className="absolute mt-1 text-[8px] font-bold text-amber-600">
                      {subTabsCount}
                    </span>
                  </div>
                </div>

                {isRenameMode ? (
                  <div className="flex items-center gap-2" onClick={e => e.stopPropagation()}>
                    <input
                      className="bg-white border border-slate-300 rounded px-2 py-0.5 outline-none w-32 shadow-sm text-slate-900 focus:border-accent grayscale"
                      value={tab.name}
                      autoFocus={isActive}
                      onChange={(e) => onRename(tab.id, e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          saveToHistory();
                          setIsRenameMode(false);
                        }
                      }}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-6 w-6 text-red-500 hover:text-red-600 hover:bg-red-50 p-0 transition-transform hover:scale-125"
                      onClick={() => onDelete(tab.id)}
                      title="Tab löschen"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                    {isActive && (
                      <Check className="w-4 h-4 text-green-500 cursor-pointer grayscale" onClick={() => { saveToHistory(); setIsRenameMode(false); }} />
                    )}
                  </div>
                ) : (
                  <span className="max-w-[150px] truncate">{tab.name}</span>
                )}
              </div>
              
              {!isRenameMode && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="absolute top-1 right-1 h-6 w-6 opacity-0 group-hover/tab:opacity-100 transition-opacity text-slate-400 hover:text-primary hover:bg-primary/5"
                  onClick={(e) => {
                    e.stopPropagation();
                    onAddChild(tab.id, fullPath);
                  }}
                  title="Unter-Tab hinzufügen"
                >
                  <Plus className="w-3.5 h-3.5" />
                </Button>
              )}
            </div>
          );
        })}
        
        <Button
          variant="ghost"
          size="sm"
          onClick={onAdd}
          className={cn(
            "h-8 w-8 p-0 rounded-full text-slate-400 hover:text-primary hover:bg-primary/5 ml-2 transition-all",
            isRenameMode && "grayscale"
          )}
          title="Neuen Tab auf dieser Ebene erstellen"
        >
          <Plus className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}