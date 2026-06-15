
"use client";

import React, { useState, useEffect } from "react";
import { Pencil, Plus, Sparkles, Save, Trash2, Clock, Check, ChevronRight, ChevronUp, ChevronDown, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { aiPromptExpander } from "@/ai/flows/ai-prompt-expander";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";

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

const STORAGE_KEY = "promptmachine-v16";

const createDefaultNode = (name: string): TabNode => ({
  id: Math.random().toString(36).substring(7),
  name,
  content: "",
  children: [],
  prompts: [],
});

export function PromptMachineApp() {
  const [hierarchy, setHierarchy] = useState<TabNode[]>([]);
  const [activePath, setActivePath] = useState<string[]>([]);
  const [isRenameMode, setIsRenameMode] = useState(false);
  const [isDeleteMode, setIsDeleteMode] = useState(false);
  const [isExpanding, setIsExpanding] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isNavCollapsed, setIsNavCollapsed] = useState(false);

  // Initial Load
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        setHierarchy(parsed);
        if (parsed.length > 0) {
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

  // Sync to LocalStorage
  useEffect(() => {
    if (isLoaded) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(hierarchy));
    }
  }, [hierarchy, isLoaded]);

  // Path Validator: Ensures we don't stay on deleted tabs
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

  const findNodeByPath = (path: string[]): TabNode | null => {
    let list = hierarchy;
    let current: TabNode | null = null;
    for (const id of path) {
      current = list.find((node) => node.id === id) || null;
      if (!current) return null;
      list = current.children;
    }
    return current;
  };

  const updateNodeAtCurrentPath = (updates: Partial<TabNode>) => {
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
  };

  const handleCopy = (text: string) => {
    navigator.clipboard.writeText(text).catch(err => {
      // Failed to copy
    });
  };

  const handleSavePrompt = () => {
    const currentNode = findNodeByPath(activePath);
    if (!currentNode || !currentNode.content.trim()) return;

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

    // Auto copy on save
    handleCopy(textToSave);
  };

  const handleDeletePromptEntry = (promptId: string) => {
    const currentNode = findNodeByPath(activePath);
    if (!currentNode) return;
    updateNodeAtCurrentPath({
      prompts: (currentNode.prompts || []).filter(p => p.id !== promptId)
    });
  };

  const handleLoadPrompt = (text: string) => {
    updateNodeAtCurrentPath({ content: text });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAddTabAtLevel = (levelIndex: number) => {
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

  const handleDeleteTab = (idToDelete: string) => {
    if (!window.confirm("Diesen Tab und alle seine Unterinhalte wirklich löschen?")) return;

    setHierarchy(prev => {
      const filterNodes = (nodes: TabNode[]): TabNode[] => {
        return nodes
          .filter(node => node.id !== idToDelete)
          .map(node => ({
            ...node,
            children: filterNodes(node.children || [])
          }));
      };

      const nextHierarchy = filterNodes(prev);
      if (nextHierarchy.length === 0) {
        return [createDefaultNode("Haupt-Tab")];
      }
      return nextHierarchy;
    });

    // Clean up active path immediately if necessary to avoid broken view
    setActivePath(current => {
      if (current.includes(idToDelete)) {
        const idx = current.indexOf(idToDelete);
        return current.slice(0, idx);
      }
      return current;
    });
  };

  const handleExpandPrompt = async () => {
    const currentNode = findNodeByPath(activePath);
    if (!currentNode || !currentNode.content.trim()) return;
    setIsExpanding(true);
    try {
      const expanded = await aiPromptExpander({ briefPromptIdea: currentNode.content });
      updateNodeAtCurrentPath({ content: expanded });
    } catch (error) {
      // Failed to expand
    } finally {
      setIsExpanding(false);
    }
  };

  const currentNode = findNodeByPath(activePath);

  return (
    <div className="flex flex-col min-h-screen bg-slate-50 text-foreground">
      <header className="flex items-center justify-between px-6 py-4 bg-white border-b shadow-sm sticky top-0 z-50">
        <div className="flex items-center gap-2">
          <div className="bg-primary p-2 rounded-lg">
            <Sparkles className="w-6 h-6 text-white" />
          </div>
          <h1 className="text-2xl font-headline font-bold text-slate-800 tracking-tight">
            Promptmachine
          </h1>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant={isRenameMode ? "default" : "outline"}
            size="icon"
            onClick={() => { setIsRenameMode(!isRenameMode); setIsDeleteMode(false); }}
            title="Tabs umbenennen"
            className={cn(isRenameMode && "bg-accent hover:bg-accent/90")}
          >
            <Pencil className="w-5 h-5" />
          </Button>
          <Button
            variant={isDeleteMode ? "destructive" : "outline"}
            size="icon"
            onClick={() => { setIsDeleteMode(!isDeleteMode); setIsRenameMode(false); }}
            title="Lösch-Modus aktivieren"
          >
            <Trash2 className="w-5 h-5" />
          </Button>
        </div>
      </header>

      <nav className={cn(
        "bg-white sticky top-[73px] z-40 transition-all duration-300 shadow-sm border-b",
        isNavCollapsed ? "h-2 border-b-4 border-slate-300 overflow-hidden" : "min-h-[72px]"
      )}>
        {!isNavCollapsed && (
          <div className="flex flex-col">
            {Array.from({ length: activePath.length + 1 }).map((_, index) => (
              <TabRow
                key={index}
                level={index}
                hierarchy={hierarchy}
                activePath={activePath}
                setActivePath={setActivePath}
                onAdd={() => handleAddTabAtLevel(index)}
                isRenameMode={isRenameMode}
                isDeleteMode={isDeleteMode}
                onRename={handleRenameTab}
                onDelete={handleDeleteTab}
                setIsRenameMode={setIsRenameMode}
              />
            ))}
          </div>
        )}
        
        {/* Verbesserter Toggle-Button: Weiter nach unten versetzt und markanter */}
        <div className="absolute left-1/2 -bottom-10 -translate-x-1/2 flex items-center justify-center z-[60]">
          <Button
            variant="secondary"
            size="icon"
            onClick={() => setIsNavCollapsed(!isNavCollapsed)}
            className="w-14 h-12 rounded-full shadow-2xl border-4 border-slate-200 bg-white hover:bg-slate-50 hover:scale-110 transition-all flex items-center justify-center ring-4 ring-primary/5"
            title={isNavCollapsed ? "Tabs ausklappen" : "Tabs einklappen"}
          >
            {isNavCollapsed ? (
              <ChevronDown className="w-7 h-7 text-primary" />
            ) : (
              <ChevronUp className="w-7 h-7 text-primary" />
            )}
          </Button>
        </div>
      </nav>

      <main className="flex-1 p-6 max-w-6xl mx-auto w-full pt-16">
        {currentNode ? (
          <div className="flex flex-col gap-10">
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-2 px-2">
                <div className="w-2 h-8 bg-accent rounded-full" />
                <h2 className="text-xl font-headline font-bold text-slate-700">
                  Editor
                </h2>
              </div>
              
              <div className="bg-white rounded-2xl shadow-xl border border-slate-200 overflow-hidden min-h-[500px] flex flex-col">
                <Textarea
                  className="flex-1 w-full p-8 text-xl font-body resize-none border-none focus-visible:ring-0 bg-transparent placeholder:text-slate-300 leading-relaxed"
                  placeholder={`In "${currentNode.name}" schreiben...`}
                  value={currentNode.content}
                  onChange={(e) => updateNodeAtCurrentPath({ content: e.target.value })}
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

                    <div className="flex gap-3 flex-shrink-0 ml-auto">
                      <Button
                        variant="outline"
                        onClick={handleExpandPrompt}
                        disabled={isExpanding || !currentNode.content}
                        className="flex items-center gap-2 border-accent text-accent hover:bg-accent/5"
                      >
                        <Sparkles className={cn("w-4 h-4", isExpanding && "animate-spin")} />
                        {isExpanding ? "KI arbeitet..." : "KI Erweitern"}
                      </Button>
                      <Button
                        onClick={handleSavePrompt}
                        disabled={!currentNode.content.trim()}
                        className="flex items-center gap-2 bg-primary shadow-md hover:shadow-lg transition-all"
                      >
                        <Save className="w-4 h-4" />
                        Prompt speichern
                      </Button>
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
                    <Card key={prompt.id} className="p-6 hover:shadow-lg transition-all border-slate-200 bg-white group">
                      <div className="flex justify-between items-center mb-4">
                        <div className="flex items-center gap-2 text-slate-400">
                          <Clock className="w-3 h-3" />
                          <span className="text-xs font-medium">
                            {new Date(prompt.createdAt).toLocaleString('de-DE')}
                          </span>
                        </div>
                        <div className="flex gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          <Button 
                            variant="outline" 
                            size="sm" 
                            onClick={() => handleCopy(prompt.text)}
                            className="h-8 px-3 text-accent border-accent hover:bg-accent hover:text-white"
                          >
                            <Copy className="w-3 h-3 mr-2" />
                            Kopieren
                          </Button>
                          <Button 
                            variant="secondary" 
                            size="sm" 
                            onClick={() => handleLoadPrompt(prompt.text)}
                            className="h-8 px-3"
                          >
                            <Pencil className="w-3 h-3 mr-2" />
                            Bearbeiten
                          </Button>
                          <Button 
                            variant="ghost" 
                            size="sm" 
                            onClick={() => handleDeletePromptEntry(prompt.id)}
                            className="h-8 px-2 text-red-500 hover:text-red-600 hover:bg-red-50"
                          >
                            <Trash2 className="w-4 h-4" />
                          </Button>
                        </div>
                      </div>
                      <p className="text-slate-700 whitespace-pre-wrap font-body text-lg leading-relaxed">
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
  setActivePath: React.Dispatch<React.SetStateAction<string[]>>;
  onAdd: () => void;
  isRenameMode: boolean;
  isDeleteMode: boolean;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
  setIsRenameMode: (val: boolean) => void;
}

function TabRow({
  level,
  hierarchy,
  activePath,
  setActivePath,
  onAdd,
  isRenameMode,
  isDeleteMode,
  onRename,
  onDelete,
  setIsRenameMode,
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

  if (tabsToShow.length === 0 && level > activePath.length) return null;

  return (
    <div className={cn(
      "flex items-center overflow-x-auto whitespace-nowrap scrollbar-hide px-4 border-b last:border-b-0",
      level > 0 ? "bg-slate-50/80 min-h-[64px]" : "bg-white min-h-[72px]"
    )}>
      <div className="flex items-center gap-1">
        {tabsToShow.map((tab) => {
          const isActive = activePath[level] === tab.id;
          const fullPath = [...activePath.slice(0, level), tab.id];
          const subTabsCount = tab.children?.length || 0;
          const promptCount = tab.prompts?.length || 0;
          
          return (
            <div key={tab.id} className="relative flex items-center shrink-0">
              <div
                onClick={() => !isDeleteMode && setActivePath(fullPath)}
                className={cn(
                  "flex items-center gap-3 px-6 transition-all duration-200 border-b-2 font-medium text-sm select-none",
                  isActive
                    ? "bg-accent/10 text-accent border-accent"
                    : "border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100/50",
                  level === 0 ? "h-[72px]" : "h-[64px]",
                  isDeleteMode ? "opacity-30 pointer-events-none grayscale" : "cursor-pointer"
                )}
              >
                {/* Duale Badges */}
                <div className="flex flex-col gap-0.5 items-center justify-center -ml-2">
                  <span className="flex items-center justify-center w-5 h-5 text-[10px] font-bold rounded-full bg-emerald-500 text-white shadow-sm border border-white" title="Prompts">
                    {promptCount}
                  </span>
                  <span className="flex items-center justify-center w-5 h-5 text-[10px] font-bold rounded-full bg-amber-600 text-white shadow-sm border border-white" title="Unter-Tabs">
                    {subTabsCount}
                  </span>
                </div>

                {isRenameMode && isActive ? (
                  <div className="flex items-center gap-1" onClick={e => e.stopPropagation()}>
                    <input
                      className="bg-white border border-accent rounded px-2 py-0.5 outline-none w-32 shadow-sm text-slate-900"
                      value={tab.name}
                      autoFocus
                      onChange={(e) => onRename(tab.id, e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && setIsRenameMode(false)}
                    />
                    <Check className="w-4 h-4 text-green-500" />
                  </div>
                ) : (
                  <span className="max-w-[150px] truncate">{tab.name}</span>
                )}
              </div>

              {/* Robustes Lösch-System: Absolute Überlagerung im Löschmodus */}
              {isDeleteMode && (
                <div className="absolute inset-0 z-50 flex items-center justify-center pointer-events-none">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onDelete(tab.id);
                    }}
                    className="pointer-events-auto h-11 w-11 bg-red-600 text-white rounded-full flex items-center justify-center shadow-2xl border-2 border-white hover:bg-red-700 active:scale-90 transition-all cursor-pointer"
                    title="Tab löschen"
                  >
                    <Trash2 className="w-6 h-6" />
                  </button>
                </div>
              )}
            </div>
          );
        })}
        
        <Button
          variant="ghost"
          size="sm"
          onClick={onAdd}
          className="h-8 w-8 p-0 rounded-full text-slate-400 hover:text-primary hover:bg-primary/5 ml-2"
          title="Neuen Tab auf dieser Ebene erstellen"
        >
          <Plus className="w-4 h-4" />
        </Button>
      </div>
    </div>
  );
}
