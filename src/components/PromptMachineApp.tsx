
"use client";

import React, { useState, useEffect } from "react";
import { Pencil, Plus, Sparkles, Save, Trash2, Clock, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { aiPromptExpander } from "@/ai/flows/ai-prompt-expander";
import { cn } from "@/lib/utils";
import { ScrollArea } from "@/components/ui/scroll-area";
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
  activeChildId?: string;
}

const STORAGE_KEY = "promptmachine-v2";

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

  // Load from local storage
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
        console.error("Failed to parse hierarchy", e);
        const initial = [createDefaultNode("Default")];
        setHierarchy(initial);
        setActivePath([initial[0].id]);
      }
    } else {
      const initial = [createDefaultNode("Default")];
      setHierarchy(initial);
      setActivePath([initial[0].id]);
    }
    setIsLoaded(true);
  }, []);

  // Save to local storage
  useEffect(() => {
    if (isLoaded) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(hierarchy));
    }
  }, [hierarchy, isLoaded]);

  const findNodeByPath = (path: string[]): TabNode | null => {
    let current: TabNode | null = null;
    let list = hierarchy;

    for (const id of path) {
      current = list.find((node) => node.id === id) || null;
      if (!current) return null;
      list = current.children;
    }
    return current;
  };

  const updateNodeAtCurrentPath = (updates: Partial<TabNode>) => {
    const newHierarchy = JSON.parse(JSON.stringify(hierarchy));
    let list = newHierarchy;
    let current: TabNode | null = null;

    for (const id of activePath) {
      current = list.find((node: TabNode) => node.id === id);
      if (!current) return;
      if (id === activePath[activePath.length - 1]) {
        Object.assign(current, updates);
      }
      list = current.children;
    }
    setHierarchy(newHierarchy);
  };

  const handleSavePrompt = () => {
    const currentNode = findNodeByPath(activePath);
    if (!currentNode || !currentNode.content.trim()) return;

    const newPrompt: PromptEntry = {
      id: Math.random().toString(36).substring(7),
      text: currentNode.content,
      createdAt: Date.now(),
    };

    updateNodeAtCurrentPath({
      prompts: [newPrompt, ...(currentNode.prompts || [])],
      content: "", // Clear editor after saving
    });
  };

  const handleDeletePromptEntry = (promptId: string) => {
    const currentNode = findNodeByPath(activePath);
    if (!currentNode) return;

    updateNodeAtCurrentPath({
      prompts: currentNode.prompts.filter(p => p.id !== promptId)
    });
  };

  const handleLoadPrompt = (text: string) => {
    updateNodeAtCurrentPath({ content: text });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleAddTabAtLevel = (levelIndex: number) => {
    const newHierarchy = JSON.parse(JSON.stringify(hierarchy));
    const pathUntilLevel = activePath.slice(0, levelIndex);
    
    let list = newHierarchy;
    let parent: TabNode | null = null;

    for (const id of pathUntilLevel) {
      parent = list.find((node: TabNode) => node.id === id);
      if (!parent) return;
      list = parent.children;
    }

    const newNode = createDefaultNode(`Neuer Tab`);
    list.push(newNode);
    
    const newPath = [...pathUntilLevel, newNode.id];
    setHierarchy(newHierarchy);
    setActivePath(newPath);
  };

  const handleRenameTab = (id: string, newName: string) => {
    const updateRecursively = (nodes: TabNode[]): TabNode[] => {
      return nodes.map(node => {
        if (node.id === id) return { ...node, name: newName };
        if (node.children.length > 0) return { ...node, children: updateRecursively(node.children) };
        return node;
      });
    };
    setHierarchy(updateRecursively(hierarchy));
  };

  const handleDeleteTab = (id: string, path: string[]) => {
    if (confirm("Bist du sicher, dass du diesen Tab und alle Unter-Tabs löschen möchtest?")) {
      const parentPath = path.slice(0, -1);
      const newHierarchy = JSON.parse(JSON.stringify(hierarchy));
      
      let list = newHierarchy;
      let parent: TabNode | null = null;

      for (const pId of parentPath) {
        parent = list.find((node: TabNode) => node.id === pId);
        if (!parent) return;
        list = parent.children;
      }

      const index = list.findIndex((n: TabNode) => n.id === id);
      if (index !== -1) {
        list.splice(index, 1);
        setHierarchy(newHierarchy);
        
        if (activePath.includes(id)) {
          if (list.length > 0) {
            setActivePath([...parentPath, list[0].id]);
          } else {
            setActivePath(parentPath);
          }
        }
      }
    }
  };

  const handleExpandPrompt = async () => {
    const currentNode = findNodeByPath(activePath);
    if (!currentNode || !currentNode.content.trim()) return;

    setIsExpanding(true);
    try {
      const expanded = await aiPromptExpander({ briefPromptIdea: currentNode.content });
      updateNodeAtCurrentPath({ content: expanded });
    } catch (error) {
      console.error("Expansion failed", error);
    } finally {
      setIsExpanding(false);
    }
  };

  const currentNode = findNodeByPath(activePath);

  return (
    <div className="flex flex-col min-h-screen bg-background text-foreground transition-colors duration-300">
      {/* Header */}
      <header className="flex items-center justify-between px-6 py-4 bg-white shadow-sm sticky top-0 z-20">
        <h1 className="text-2xl font-headline font-bold text-primary tracking-tight">
          Promptmachine
        </h1>
        <div className="flex items-center gap-2">
          <Button
            variant={isRenameMode ? "default" : "outline"}
            size="icon"
            onClick={() => {
              setIsRenameMode(!isRenameMode);
              setIsDeleteMode(false);
            }}
            title="Tabs umbenennen"
            className={cn(isRenameMode && "bg-accent hover:bg-accent/90")}
          >
            <Pencil className="w-5 h-5" />
          </Button>
          <Button
            variant={isDeleteMode ? "destructive" : "outline"}
            size="icon"
            onClick={() => {
              setIsDeleteMode(!isDeleteMode);
              setIsRenameMode(false);
            }}
            title="Tabs löschen"
          >
            <Trash2 className="w-5 h-5" />
          </Button>
        </div>
      </header>

      {/* Hierarchy Rows */}
      <div className="flex flex-col shadow-inner sticky top-[72px] z-10">
        {activePath.map((_, index) => (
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
          />
        ))}
        <TabRow
          key={activePath.length}
          level={activePath.length}
          hierarchy={hierarchy}
          activePath={activePath}
          setActivePath={setActivePath}
          onAdd={() => handleAddTabAtLevel(activePath.length)}
          isRenameMode={isRenameMode}
          isDeleteMode={isDeleteMode}
          onRename={handleRenameTab}
          onDelete={handleDeleteTab}
          isPlaceholderRow={true}
        />
      </div>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col p-6 max-w-5xl mx-auto w-full gap-8">
        {/* Prompt Editor Area */}
        {currentNode && (
          <div className="flex flex-col gap-4">
            <div className="bg-white rounded-xl shadow-lg border border-border flex flex-col overflow-hidden">
              <div className="flex items-center justify-between p-4 border-b bg-slate-50">
                <span className="font-headline font-semibold text-slate-700">
                  Editor: <span className="text-accent">{currentNode.name}</span>
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleExpandPrompt}
                    disabled={isExpanding || !currentNode.content}
                    className="flex items-center gap-2 border-accent text-accent hover:bg-accent/5"
                  >
                    <Sparkles className={cn("w-4 h-4", isExpanding && "animate-pulse")} />
                    {isExpanding ? "KI Erweitern" : "KI Erweitern"}
                  </Button>
                  <Button
                    size="sm"
                    onClick={handleSavePrompt}
                    disabled={!currentNode.content.trim()}
                    className="flex items-center gap-2"
                  >
                    <Save className="w-4 h-4" />
                    Prompt speichern
                  </Button>
                </div>
              </div>
              <div className="min-h-[300px] relative">
                <Textarea
                  className="w-full h-full min-h-[300px] p-6 text-lg font-body resize-none border-none focus-visible:ring-0 bg-transparent placeholder:text-slate-300"
                  placeholder="Schreibe hier deine Prompt-Idee..."
                  value={currentNode.content}
                  onChange={(e) => updateNodeAtCurrentPath({ content: e.target.value })}
                />
              </div>
            </div>

            {/* Saved Prompts History */}
            <div className="flex flex-col gap-4">
              <div className="flex items-center gap-2 text-slate-500 font-headline font-semibold px-2">
                <Clock className="w-5 h-5" />
                <h2>Gespeicherte Prompts</h2>
              </div>
              
              <div className="flex flex-col gap-4">
                {currentNode.prompts && currentNode.prompts.length > 0 ? (
                  currentNode.prompts.map((prompt) => (
                    <Card key={prompt.id} className="p-4 hover:shadow-md transition-shadow group relative bg-white">
                      <div className="flex justify-between items-start mb-2">
                        <span className="text-xs text-slate-400">
                          {new Date(prompt.createdAt).toLocaleString()}
                        </span>
                        <div className="flex gap-2">
                          <Button 
                            variant="ghost" 
                            size="sm" 
                            onClick={() => handleLoadPrompt(prompt.text)}
                            className="h-8 px-2 text-primary hover:text-primary hover:bg-primary/5"
                          >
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
                      <p className="text-slate-700 whitespace-pre-wrap font-body line-clamp-6">
                        {prompt.text}
                      </p>
                    </Card>
                  ))
                ) : (
                  <div className="text-center py-12 bg-slate-50 rounded-xl border border-dashed border-slate-200 text-slate-400">
                    Noch keine gespeicherten Prompts für diesen Tab.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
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
  onDelete: (id: string, path: string[]) => void;
  isPlaceholderRow?: boolean;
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
  isPlaceholderRow = false,
}: TabRowProps) {
  let tabsToShow: TabNode[] = [];
  if (level === 0) {
    tabsToShow = hierarchy;
  } else {
    let current: TabNode | null = null;
    let list = hierarchy;
    for (let i = 0; i < level; i++) {
      current = list.find((n) => n.id === activePath[i]) || null;
      if (!current) break;
      list = current.children;
    }
    tabsToShow = list;
  }

  if (isPlaceholderRow && tabsToShow.length === 0 && level > 0 && level === activePath.length) {
  } else if (isPlaceholderRow) {
    return null;
  }

  return (
    <div className="flex items-center bg-white border-b overflow-x-auto whitespace-nowrap scrollbar-hide px-4 min-h-[50px]">
      <div className="flex items-center gap-1">
        {tabsToShow.map((tab) => {
          const isActive = activePath[level] === tab.id;
          return (
            <div key={tab.id} className="relative group flex items-center">
              <Button
                variant={isActive ? "default" : "ghost"}
                size="sm"
                onClick={() => {
                  const newPath = [...activePath.slice(0, level), tab.id];
                  setActivePath(newPath);
                }}
                className={cn(
                  "rounded-none h-[50px] px-6 text-sm font-medium border-b-2 transition-all duration-200",
                  isActive
                    ? "bg-accent/5 text-accent border-accent hover:bg-accent/10"
                    : "border-transparent hover:bg-slate-100 text-slate-500 hover:text-slate-900"
                )}
              >
                {isRenameMode ? (
                  <input
                    className="bg-transparent outline-none border-b border-accent w-24 text-center"
                    value={tab.name}
                    autoFocus
                    onChange={(e) => onRename(tab.id, e.target.value)}
                    onClick={(e) => e.stopPropagation()}
                  />
                ) : (
                  <span>{tab.name}</span>
                )}
              </Button>
              {isDeleteMode && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onDelete(tab.id, [...activePath.slice(0, level), tab.id]);
                  }}
                  className="absolute top-1 right-1 bg-red-500 text-white rounded-full p-1 hover:bg-red-600 transition-colors z-20 shadow-sm"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              )}
            </div>
          );
        })}
        <Button
          variant="ghost"
          size="icon"
          onClick={onAdd}
          className="h-[50px] w-[50px] rounded-none text-slate-400 hover:text-primary hover:bg-slate-50"
        >
          <Plus className="w-5 h-5" />
        </Button>
      </div>
    </div>
  );
}
